import type { DB } from '../db/database.js';
import { RECO_FEATURES } from './reco.js';
import { TRACKED_FEATURES } from './events.js';
import { toServiceEvent } from './forwarder.js';
import type { Pseudonymizer } from './pseudonyms.js';

/**
 * Données des 4 vues du back-office (sujet, INSTRUMENTATION.md §5). Lecture seule.
 * Aucun identifiant de villageois ne sort d'ici : seulement des pseudonymes.
 */

export const LOW_STOCK = 5;
export type Period = '30' | '90' | 'all';

interface ProductSales {
  id: string;
  name: string;
  brand: string;
  stock: number;
  units: number;
  revenue: number;
}

export function createAdminService(db: DB, pseudo: Pseudonymizer, now: () => Date = () => new Date()) {
  /** Dernier jour de l'historique : les périodes partent de là (l'historique fourni s'arrête au 31/10/2026). */
  const lastDay = () =>
    (db.prepare('SELECT MAX(ordered_at) AS d FROM orders').get() as { d: string | null }).d ?? now().toISOString().slice(0, 10);

  function sales(period: Period) {
    const to = lastDay();
    const from = period === 'all' ? null : (db.prepare('SELECT date(?, ?) AS d').get(to, `-${period} days`) as { d: string }).d;
    // Un seul passage sur les lignes de commande : d'abord les commandes de la période (index sur la date), puis leurs lignes.
    const unitsByProduct = new Map(
      (db
        .prepare(
          `SELECT l.product_id AS id, SUM(l.quantity) AS units
           FROM orders o CROSS JOIN order_lines l ON l.order_id = o.id
           WHERE (@from IS NULL OR o.ordered_at > @from)
           GROUP BY l.product_id`,
        )
        .all({ from }) as { id: string; units: number }[]).map((r) => [r.id, r.units]),
    );
    const products = db.prepare('SELECT id, name, brand, stock, price_bells FROM products').all() as {
      id: string;
      name: string;
      brand: string;
      stock: number;
      price_bells: number;
    }[];
    const withSales: ProductSales[] = products.map((p) => {
      const units = unitsByProduct.get(p.id) ?? 0;
      return { id: p.id, name: p.name, brand: p.brand, stock: p.stock, units, revenue: units * p.price_bells };
    });
    const best = withSales
      .filter((p) => p.units > 0)
      .sort((a, b) => b.units - a.units || a.id.localeCompare(b.id))
      .slice(0, 10);
    // Pires ventes : parmi les produits en stock (un produit en rupture ne pouvait pas se vendre), ventes nulles comprises.
    const worst = withSales
      .filter((p) => p.stock > 0)
      .sort((a, b) => a.units - b.units || a.id.localeCompare(b.id))
      .slice(0, 10);
    const orders = (db.prepare('SELECT COUNT(*) AS n FROM orders WHERE (@from IS NULL OR ordered_at > @from)').get({ from }) as { n: number }).n;
    const totals = {
      orders,
      units: withSales.reduce((sum, p) => sum + p.units, 0),
      revenue: withSales.reduce((sum, p) => sum + p.revenue, 0),
    };
    const lowStock = db
      .prepare('SELECT id, name, brand, stock FROM products WHERE stock > 0 AND stock <= ? ORDER BY stock, id')
      .all(LOW_STOCK) as { id: string; name: string; brand: string; stock: number }[];
    const outOfStock = db
      .prepare(
        `SELECT p.id, p.name, p.brand, r.reported_at AS reportedAt
         FROM products p LEFT JOIN stock_reports r ON r.product_id = p.id AND r.stock <= 0
         WHERE p.stock <= 0 ORDER BY p.id`,
      )
      .all() as { id: string; name: string; brand: string; reportedAt: string | null }[];
    return {
      period,
      from: from ?? (db.prepare('SELECT MIN(ordered_at) AS d FROM orders').get() as { d: string | null }).d,
      to,
      totals,
      best,
      worst,
      lowStockThreshold: LOW_STOCK,
      lowStock,
      outOfStock,
      reportedCount: outOfStock.filter((p) => p.reportedAt).length,
      payments: payments(),
    };
  }

  /** Paiements Stripe (mode test) : nombre par état et les derniers, avec le pseudonyme du villageois. */
  function payments() {
    const counts = Object.fromEntries(
      (db.prepare('SELECT status, COUNT(*) AS n FROM payments GROUP BY status').all() as { status: string; n: number }[]).map((r) => [
        r.status,
        r.n,
      ]),
    );
    const latest = (
      db
        .prepare(
          `SELECT id, villager_id, status, total_bells, order_id, failure, created_at, updated_at
           FROM payments ORDER BY created_at DESC, id DESC LIMIT 8`,
        )
        .all() as {
        id: string;
        villager_id: string;
        status: string;
        total_bells: number;
        order_id: string | null;
        failure: string | null;
        created_at: string;
        updated_at: string;
      }[]
    ).map((p) => ({
      id: p.id,
      // Compte effacé (pseudonyme E-…) : plus personne derrière ce paiement.
      villager: p.villager_id.startsWith('V-') ? pseudo.pseudonym(p.villager_id) : null,
      status: p.status,
      totalBells: p.total_bells,
      orderId: p.order_id,
      failure: p.failure,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
    }));
    return { counts, latest };
  }

  /** Villageois les plus actifs (ou ceux dont le pseudonyme commence par `q`), sans leur identifiant. */
  function villagers(q = '') {
    const rows = db
      .prepare(
        `SELECT v.id,
                (SELECT COUNT(*) FROM orders o WHERE o.villager_id = v.id) AS orders,
                (SELECT MAX(ordered_at) FROM orders o WHERE o.villager_id = v.id) AS last_order,
                (SELECT COUNT(*) FROM events e WHERE e.user_id = v.id) AS events,
                (SELECT MAX(occurred_at) FROM events e WHERE e.user_id = v.id) AS last_event
         FROM villagers v`,
      )
      .all() as { id: string; orders: number; last_order: string | null; events: number; last_event: string | null }[];
    const needle = q.trim().toLowerCase();
    const list = rows
      .map((r) => {
        const lastActivity = [r.last_order, r.last_event?.slice(0, 10) ?? null].filter(Boolean).sort().pop() ?? null;
        return { pseudonym: pseudo.pseudonym(r.id), orders: r.orders, events: r.events, lastActivity };
      })
      .filter((v) => !needle || v.pseudonym.startsWith(needle))
      .sort((a, b) => b.events - a.events || (b.lastActivity ?? '').localeCompare(a.lastActivity ?? '') || b.orders - a.orders);
    return { total: list.length, items: list.slice(0, 50) };
  }

  /** Ce que le service de recommandation reçoit sur un villageois : achats, événements, préférences, consentements. */
  function villager(code: string) {
    const id = pseudo.resolve(code);
    if (!id) return null;
    const p = pseudo.pseudonym(id);
    const orders = db
      .prepare(
        `SELECT o.id, o.ordered_at AS date, COUNT(l.product_id) AS products, SUM(l.quantity * pr.price_bells) AS amount
         FROM orders o JOIN order_lines l ON l.order_id = o.id JOIN products pr ON pr.id = l.product_id
         WHERE o.villager_id = ? GROUP BY o.id ORDER BY o.ordered_at DESC, o.order_number DESC`,
      )
      .all(id) as { id: string; date: string; products: number; amount: number }[];
    const topProducts = db
      .prepare(
        `SELECT pr.id, pr.name, SUM(l.quantity) AS units, COUNT(*) AS orders
         FROM order_lines l JOIN orders o ON o.id = l.order_id JOIN products pr ON pr.id = l.product_id
         WHERE o.villager_id = ? GROUP BY pr.id ORDER BY orders DESC, units DESC LIMIT 5`,
      )
      .all(id) as { id: string; name: string; units: number; orders: number }[];
    const eventRows = db
      .prepare('SELECT type, payload, forwarded_at, forward_error FROM events WHERE user_id = ? ORDER BY id DESC')
      .all(id) as { type: string; payload: string; forwarded_at: string | null; forward_error: string | null }[];
    const status = (r: (typeof eventRows)[number]) =>
      r.type === 'feature_used' ? 'site' : r.forwarded_at === null ? 'pending' : r.forward_error ? 'refused' : 'sent';
    const byType = new Map<string, { type: string; sent: number; pending: number; refused: number; site: number }>();
    for (const r of eventRows) {
      const t = byType.get(r.type) ?? { type: r.type, sent: 0, pending: 0, refused: 0, site: 0 };
      t[status(r)] += 1;
      byType.set(r.type, t);
    }
    // Tel que le service le reçoit (champs du contrat), avec le pseudonyme à la place de l'identifiant.
    const latest = eventRows.slice(0, 20).map((r) => {
      const payload = JSON.parse(r.payload) as Record<string, unknown>;
      // Les statistiques d'usage ne partent pas au service : on montre ce que le site garde.
      const sent = r.type === 'feature_used' ? { ...toServiceEvent(payload), feature_name: payload.feature_name } : toServiceEvent(payload);
      return { ...sent, user_id: sent.user_id ? `pseudonyme ${p}` : null, status: status(r), reason: r.forward_error };
    });
    const prefs = db
      .prepare('SELECT declared_diets, declared_allergens, favorite_categories, prefs_pending FROM villagers WHERE id = ?')
      .get(id) as { declared_diets: string; declared_allergens: string; favorite_categories: string; prefs_pending: number } | undefined;
    const consent = db.prepare('SELECT personalization, analytics, version, updated_at FROM consents WHERE account_id = ?').get(id) as
      | { personalization: number; analytics: number; version: string; updated_at: string }
      | undefined;
    const account = db.prepare('SELECT pin_hash IS NOT NULL AS active, created_at FROM accounts WHERE id = ?').get(id) as
      | { active: number; created_at: string }
      | undefined;
    return {
      pseudonym: p,
      account: { onSite: !!account?.active, since: account?.active ? account.created_at : null },
      orders: { count: orders.length, latest: orders.slice(0, 5), topProducts },
      events: { total: eventRows.length, byType: [...byType.values()], latest },
      preferences: prefs
        ? {
            diets: JSON.parse(prefs.declared_diets) as string[],
            allergens: JSON.parse(prefs.declared_allergens) as string[],
            favoriteCategories: JSON.parse(prefs.favorite_categories) as string[],
            pendingForService: prefs.prefs_pending === 1,
          }
        : null,
      consents: consent
        ? { personalization: consent.personalization === 1, analytics: consent.analytics === 1, version: consent.version, updatedAt: consent.updated_at }
        : null,
    };
  }

  /** Flux d'événements vers le service : envoyés, en attente, refusés par le site ou par le service, par heure sur 24 h. */
  function flow(excludeSimulated: boolean) {
    const sim = excludeSimulated ? 'AND simulated = 0' : '';
    const totals = db
      .prepare(
        `SELECT COUNT(*) AS received,
                COALESCE(SUM(forwarded_at IS NOT NULL AND forward_error IS NULL), 0) AS sent,
                COALESCE(SUM(forwarded_at IS NULL), 0) AS pending,
                COALESCE(SUM(forward_error IS NOT NULL), 0) AS rejectedByService
         FROM events WHERE type != 'feature_used' ${sim}`,
      )
      .get() as { received: number; sent: number; pending: number; rejectedByService: number };
    const rejectedBySite = (db.prepare('SELECT COUNT(*) AS n FROM rejected_events').get() as { n: number }).n;
    const byType = db
      .prepare(
        `SELECT type, COUNT(*) AS received,
                COALESCE(SUM(forwarded_at IS NOT NULL AND forward_error IS NULL), 0) AS sent,
                COALESCE(SUM(forwarded_at IS NULL), 0) AS pending,
                COALESCE(SUM(forward_error IS NOT NULL), 0) AS rejectedByService
         FROM events WHERE type != 'feature_used' ${sim} GROUP BY type ORDER BY received DESC`,
      )
      .all() as { type: string; received: number; sent: number; pending: number; rejectedByService: number }[];

    // 24 dernières heures, heure par heure (heure UTC du serveur)
    const end = new Date(now());
    end.setUTCMinutes(0, 0, 0);
    const hours = Array.from({ length: 24 }, (_, i) => new Date(end.getTime() - (23 - i) * 3_600_000).toISOString().slice(0, 13));
    const since = `${hours[0]}:00:00`;
    const count = (sql: string) =>
      new Map((db.prepare(sql).all(since) as { h: string; n: number }[]).map((r) => [r.h, r.n]));
    const received = count(`SELECT substr(received_at, 1, 13) AS h, COUNT(*) AS n FROM events WHERE received_at >= ? AND type != 'feature_used' ${sim} GROUP BY h`);
    const sent = count(`SELECT substr(forwarded_at, 1, 13) AS h, COUNT(*) AS n FROM events WHERE forwarded_at >= ? AND forward_error IS NULL ${sim} GROUP BY h`);
    const refused = count(`SELECT substr(forwarded_at, 1, 13) AS h, COUNT(*) AS n FROM events WHERE forwarded_at >= ? AND forward_error IS NOT NULL ${sim} GROUP BY h`);
    const siteRejected = count('SELECT substr(received_at, 1, 13) AS h, COUNT(*) AS n FROM rejected_events WHERE received_at >= ? GROUP BY h');
    const hourly = hours.map((h) => ({
      hour: `${h}:00:00Z`,
      received: received.get(h) ?? 0,
      sent: sent.get(h) ?? 0,
      rejectedByService: refused.get(h) ?? 0,
      rejectedBySite: siteRejected.get(h) ?? 0,
    }));

    const siteRejections = (db.prepare('SELECT received_at AS at, raw, reason FROM rejected_events ORDER BY id DESC LIMIT 10').all() as {
      at: string;
      raw: string;
      reason: string;
    }[]).map((r) => {
      let type: string | null = null;
      try {
        type = (JSON.parse(r.raw) as { type?: string })?.type ?? null;
      } catch {
        /* contenu illisible : seul le motif compte */
      }
      return { at: r.at, type, reason: r.reason };
    });
    const serviceRejections = db
      .prepare(`SELECT forwarded_at AS at, type, forward_error AS reason FROM events WHERE forward_error IS NOT NULL ${sim} ORDER BY id DESC LIMIT 10`)
      .all() as { at: string; type: string; reason: string }[];
    const waiting = {
      preferences: (db.prepare('SELECT COUNT(*) AS n FROM villagers WHERE prefs_pending = 1').get() as { n: number }).n,
      erasures: (db.prepare('SELECT COUNT(*) AS n FROM erasures').get() as { n: number }).n,
    };
    return { totals: { ...totals, rejectedBySite }, byType, hourly, siteRejections, serviceRejections, waiting };
  }

  /** Recommandations affichées, cliquées, écartées, ajoutées au panier ; fonctionnalités utilisées. */
  function recoUsage(excludeSimulated: boolean) {
    const sim = excludeSimulated ? 'AND simulated = 0' : '';
    const perFeature = (type: string, extra = 'COUNT(*)') =>
      new Map(
        (db
          .prepare(`SELECT json_extract(payload, '$.feature') AS f, ${extra} AS n FROM events WHERE type = ? ${sim} GROUP BY f`)
          .all(type) as { f: string; n: number }[]).map((r) => [r.f, r.n]),
      );
    const blocks = perFeature('recommendation_shown');
    const products = perFeature('recommendation_shown', "SUM(json_array_length(json_extract(payload, '$.product_ids')))");
    const clicks = perFeature('recommendation_clicked');
    const dismissed = perFeature('recommendation_dismissed');
    const features = RECO_FEATURES.map((feature) => {
      const shown = products.get(feature) ?? 0;
      const clicked = clicks.get(feature) ?? 0;
      return {
        feature,
        blocks: blocks.get(feature) ?? 0,
        shown,
        clicked,
        dismissed: dismissed.get(feature) ?? 0,
        clickRate: shown ? Math.round((clicked / shown) * 1000) / 10 : null,
      };
    });
    const adds = db
      .prepare(
        `SELECT json_extract(payload, '$.source') AS source, COUNT(*) AS adds, SUM(json_extract(payload, '$.quantity')) AS units
         FROM events WHERE type = 'cart_item_added' ${sim} GROUP BY source ORDER BY adds DESC`,
      )
      .all() as { source: string; adds: number; units: number }[];
    const usageRows = new Map(
      (db
        .prepare(
          `SELECT json_extract(payload, '$.feature_name') AS name, COUNT(*) AS uses, COUNT(DISTINCT session_id) AS sessions,
                  COUNT(DISTINCT user_id) AS villagers, MIN(occurred_at) AS firstUse
           FROM events WHERE type = 'feature_used' ${sim} GROUP BY name`,
        )
        .all() as { name: string; uses: number; sessions: number; villagers: number; firstUse: string }[]).map((r) => [r.name, r]),
    );
    const usage = TRACKED_FEATURES.map((name) => {
      const r = usageRows.get(name);
      return { name, uses: r?.uses ?? 0, sessions: r?.sessions ?? 0, villagers: r?.villagers ?? 0, firstUse: r?.firstUse ?? null };
    });
    const sessions = (db.prepare(`SELECT COUNT(DISTINCT session_id) AS n FROM events WHERE 1 = 1 ${sim}`).get() as { n: number }).n;
    const simulatedSessions = (db.prepare('SELECT COUNT(DISTINCT session_id) AS n FROM events WHERE simulated = 1').get() as { n: number }).n;
    return { features, adds, usage, sessions, simulatedSessions };
  }

  return { sales, villagers, villager, flow, recoUsage };
}

export type AdminService = ReturnType<typeof createAdminService>;
