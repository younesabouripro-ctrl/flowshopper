import { randomBytes } from 'node:crypto';
import type { DB } from '../db/database.js';

/**
 * Page « Mes données » (droit d'accès et droit à l'effacement, PRIVACY.md §5).
 * L'effacement supprime le compte et tout ce qui le concerne ; les commandes sont gardées pour la comptabilité,
 * mais détachées de l'identité (D-27). Le service de recommandation est prévenu par DELETE /villagers/{id}
 * (CONTRACT.md §6), tout de suite si possible, sinon par l'envoi automatique (table erasures).
 */

const EVENT_LIMIT = 50;

export interface EventLine {
  type: string;
  occurredAt: string;
  productId: string | null;
  productName: string | null;
  detail: string | null;
  /** sent : reçu par le service ; pending : pas encore envoyé ; refused : refusé par le service ; site : reste sur le site */
  sharing: 'sent' | 'pending' | 'refused' | 'site';
}

export class EraseError extends Error {}

/** `forgetShared` : retire le villageois d'un panier partagé (ou le ferme s'il l'avait créé) avant l'effacement. */
export function createMyDataService(db: DB, now: () => Date = () => new Date(), forgetShared?: (villagerId: string) => void) {
  return {
    summary(villagerId: string) {
      const account = db.prepare('SELECT id, created_at, budget_bells FROM accounts WHERE id = ?').get(villagerId) as
        | { id: string; created_at: string; budget_bells: number | null }
        | undefined;
      const counts = db
        .prepare(
          `SELECT COUNT(*) AS total,
                  SUM(type != 'feature_used' AND forwarded_at IS NOT NULL AND forward_error IS NULL) AS sent,
                  SUM(type != 'feature_used' AND forwarded_at IS NULL) AS pending,
                  SUM(type = 'feature_used') AS site
           FROM events WHERE user_id = ?`,
        )
        .get(villagerId) as { total: number; sent: number | null; pending: number | null; site: number | null };
      const rows = db
        .prepare(
          `SELECT e.type, e.occurred_at, e.product_id, e.payload, e.forwarded_at, e.forward_error, p.name AS product_name
           FROM events e LEFT JOIN products p ON p.id = e.product_id
           WHERE e.user_id = ? ORDER BY e.id DESC LIMIT ?`,
        )
        .all(villagerId, EVENT_LIMIT) as {
        type: string;
        occurred_at: string;
        product_id: string | null;
        payload: string;
        forwarded_at: string | null;
        forward_error: string | null;
        product_name: string | null;
      }[];
      const events: EventLine[] = rows.map((r) => {
        const p = JSON.parse(r.payload) as Record<string, unknown>;
        const detail = (p.query ?? p.feature_name ?? p.feature ?? null) as string | null;
        const sharing: EventLine['sharing'] =
          r.type === 'feature_used' ? 'site' : r.forwarded_at === null ? 'pending' : r.forward_error ? 'refused' : 'sent';
        return { type: r.type, occurredAt: r.occurred_at, productId: r.product_id, productName: r.product_name, detail, sharing };
      });
      const orders = (db.prepare('SELECT COUNT(*) AS n FROM orders WHERE villager_id = ?').get(villagerId) as { n: number }).n;
      const cartItems = (db.prepare('SELECT COUNT(*) AS n FROM cart_items WHERE account_id = ?').get(villagerId) as { n: number }).n;
      return {
        account: { id: villagerId, createdAt: account?.created_at ?? null, budgetBells: account?.budget_bells ?? null },
        orders,
        cartItems,
        events: {
          total: counts.total,
          sentToService: counts.sent ?? 0,
          pending: counts.pending ?? 0,
          siteOnly: counts.site ?? 0,
          latest: events,
          limit: EVENT_LIMIT,
        },
      };
    },

    /** Efface tout ce qui concerne le villageois. `confirm` doit être son identifiant, retapé par lui. */
    erase(villagerId: string, confirm: unknown) {
      if (typeof confirm !== 'string' || confirm.trim().toUpperCase() !== villagerId) {
        throw new EraseError(`Pour confirmer, tapez votre identifiant ${villagerId}.`);
      }
      // Pseudonyme aléatoire, sans lien avec l'identifiant : les ventes restent justes, la personne n'est plus retrouvable.
      const pseudonym = `E-${randomBytes(4).toString('hex')}`;
      const n = Number.parseInt(villagerId.slice(2), 10);
      return db.transaction(() => {
        forgetShared?.(villagerId);
        const events = db.prepare('DELETE FROM events WHERE user_id = ?').run(villagerId).changes;
        db.prepare('DELETE FROM rejected_events WHERE raw LIKE ?').run(`%"user_id":"${villagerId}"%`);
        db.prepare('DELETE FROM cart_items WHERE account_id = ?').run(villagerId);
        db.prepare('DELETE FROM sessions WHERE account_id = ?').run(villagerId);
        db.prepare('DELETE FROM consents WHERE account_id = ?').run(villagerId);
        db.prepare('DELETE FROM villagers WHERE id = ?').run(villagerId);
        const orders = db.prepare('UPDATE orders SET villager_id = ? WHERE villager_id = ?').run(pseudonym, villagerId).changes;
        // Paiements : gardés comme justificatifs, sous le même pseudonyme que les commandes.
        db.prepare('UPDATE payments SET villager_id = ? WHERE villager_id = ?').run(pseudonym, villagerId);
        db.prepare('DELETE FROM accounts WHERE id = ?').run(villagerId);
        // L'identifiant ne sera jamais redonné à un nouveau villageois.
        db.prepare(
          `INSERT INTO meta (key, value) VALUES ('last_villager_number', ?)
           ON CONFLICT(key) DO UPDATE SET value = MAX(CAST(value AS INTEGER), CAST(excluded.value AS INTEGER))`,
        ).run(String(Number.isNaN(n) ? 0 : n));
        // À transmettre au service de recommandation (gardé seulement jusqu'à sa confirmation).
        db.prepare('INSERT OR REPLACE INTO erasures (villager_id, requested_at) VALUES (?, ?)').run(villagerId, now().toISOString());
        return { events, orders };
      })();
    },
  };
}

export type MyDataService = ReturnType<typeof createMyDataService>;
