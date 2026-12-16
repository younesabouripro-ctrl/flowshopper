import type { DB } from '../db/database.js';
import type { StaffRole } from './auth.js';
import type { LiveHub } from './live.js';

/**
 * Alertes du back-office (bonus Web) : ce qui demande l'attention de l'équipe de Nook, poussé en direct.
 * Une seule alerte ouverte par clé ; elle se ferme d'elle-même quand le problème disparaît.
 * « Vu » la marque comme lue (plus comptée dans le bandeau) sans la fermer.
 */
export type AlertKind = 'stock_out' | 'stock_low' | 'reco_down' | 'events_rejected' | 'payment_refund' | 'payment_no_webhook';
export type AlertSeverity = 'critical' | 'warning';
export type AlertAudience = 'all' | 'manager';

/** Stock bas : à partir de ce nombre d'exemplaires restants. */
export const LOW_STOCK = 5;
/** Un paiement revenu de Stripe sans webhook au bout de ce délai lève une alerte. */
export const NO_WEBHOOK_MINUTES = 2;
/** Le service de recommandation est déclaré injoignable après ce nombre d'échecs d'affilée. */
export const RECO_DOWN_AFTER = 2;

export interface AlertInput {
  key: string;
  kind: AlertKind;
  severity: AlertSeverity;
  audience: AlertAudience;
  title: string;
  detail: string;
  /** Ajouté au compteur (événements refusés) ; sinon le compteur ne bouge pas. */
  increment?: number;
}

interface AlertRow {
  id: number;
  key: string;
  kind: AlertKind;
  severity: AlertSeverity;
  audience: AlertAudience;
  title: string;
  detail: string;
  count: number;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
}

const view = (a: AlertRow) => ({
  id: a.id,
  kind: a.kind,
  severity: a.severity,
  title: a.title,
  detail: a.detail,
  count: a.count,
  createdAt: a.created_at,
  updatedAt: a.updated_at,
  resolvedAt: a.resolved_at,
  acknowledgedAt: a.acknowledged_at,
  acknowledgedBy: a.acknowledged_by,
});
export type AlertView = ReturnType<typeof view>;

const time = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' });

export function createAlertService(db: DB, opts: { live?: LiveHub; now?: () => Date } = {}) {
  const now = opts.now ?? (() => new Date());
  const openByKey = db.prepare('SELECT * FROM alerts WHERE key = ? AND resolved_at IS NULL');
  const byId = db.prepare('SELECT * FROM alerts WHERE id = ?');

  function notify(a: AlertRow, change: 'new' | 'updated' | 'resolved') {
    opts.live?.alert({ id: a.id, change, severity: a.severity, title: a.title }, a.audience);
  }

  /** Ouvre l'alerte, ou met à jour celle déjà ouverte pour cette clé. Une aggravation compte comme nouvelle. */
  function raise(input: AlertInput) {
    const at = now().toISOString();
    const open = openByKey.get(input.key) as AlertRow | undefined;
    if (!open) {
      const id = Number(
        db
          .prepare(
            `INSERT INTO alerts (key, kind, severity, audience, title, detail, count, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(input.key, input.kind, input.severity, input.audience, input.title, input.detail, input.increment ?? 1, at, at).lastInsertRowid,
      );
      const created = byId.get(id) as AlertRow;
      notify(created, 'new');
      return created;
    }
    const worse = open.severity === 'warning' && input.severity === 'critical';
    const same = open.title === input.title && open.detail === input.detail && open.severity === input.severity && !input.increment;
    if (same) return open;
    db.prepare(
      `UPDATE alerts SET kind = ?, severity = ?, title = ?, detail = ?, count = count + ?, updated_at = ?,
         acknowledged_at = CASE WHEN ? THEN NULL ELSE acknowledged_at END,
         acknowledged_by = CASE WHEN ? THEN NULL ELSE acknowledged_by END
       WHERE id = ?`,
    ).run(input.kind, input.severity, input.title, input.detail, input.increment ?? 0, at, worse ? 1 : 0, worse ? 1 : 0, open.id);
    const updated = byId.get(open.id) as AlertRow;
    notify(updated, worse ? 'new' : 'updated');
    return updated;
  }

  /** Ferme l'alerte ouverte pour cette clé (le problème a disparu). */
  function resolve(key: string, detail?: string) {
    const open = openByKey.get(key) as AlertRow | undefined;
    if (!open) return null;
    db.prepare('UPDATE alerts SET resolved_at = ?, detail = COALESCE(?, detail) WHERE id = ?').run(now().toISOString(), detail ?? null, open.id);
    const closed = byId.get(open.id) as AlertRow;
    notify(closed, 'resolved');
    return closed;
  }

  const visible = (role: StaffRole) => (role === 'manager' ? "audience IN ('all', 'manager')" : "audience = 'all'");

  /** Alertes ouvertes (critiques d'abord), et celles fermées dans les dernières 24 h. */
  function list(role: StaffRole) {
    const since = new Date(now().getTime() - 24 * 3600_000).toISOString();
    const open = (
      db
        .prepare(
          `SELECT * FROM alerts WHERE resolved_at IS NULL AND ${visible(role)}
           ORDER BY CASE severity WHEN 'critical' THEN 0 ELSE 1 END, updated_at DESC`,
        )
        .all() as AlertRow[]
    ).map(view);
    const resolved = (
      db
        .prepare(`SELECT * FROM alerts WHERE resolved_at >= ? AND ${visible(role)} ORDER BY resolved_at DESC, id DESC LIMIT 10`)
        .all(since) as AlertRow[]
    ).map(view);
    return { open, resolved, unread: open.filter((a) => !a.acknowledgedAt).length };
  }

  /** « Vu » : l'alerte reste ouverte, mais n'est plus comptée comme nouvelle. */
  function acknowledge(id: number, staffId: string, role: StaffRole) {
    const a = byId.get(id) as AlertRow | undefined;
    if (!a || (a.audience === 'manager' && role !== 'manager')) return null;
    if (!a.acknowledged_at) {
      db.prepare('UPDATE alerts SET acknowledged_at = ?, acknowledged_by = ? WHERE id = ?').run(now().toISOString(), staffId, id);
      notify(byId.get(id) as AlertRow, 'updated');
    }
    return view(byId.get(id) as AlertRow);
  }

  // ——— Détecteurs ———

  /** Après une vente (ou un retour en stock) : rupture, stock bas, ou alerte fermée si le stock est remonté. */
  function checkStock(productIds: string[], context = '') {
    const get = db.prepare('SELECT id, name, stock FROM products WHERE id = ?');
    for (const id of productIds) {
      const p = get.get(id) as { id: string; name: string; stock: number } | undefined;
      if (!p) continue;
      const key = `stock:${p.id}`;
      if (p.stock <= 0) {
        raise({
          key,
          kind: 'stock_out',
          severity: 'critical',
          audience: 'all',
          title: `Rupture : ${p.name}`,
          detail: `Le dernier exemplaire vient d'être vendu${context}. Le produit n'est plus proposé dans les suggestions.`,
        });
      } else if (p.stock <= LOW_STOCK) {
        raise({
          key,
          kind: 'stock_low',
          severity: 'warning',
          audience: 'all',
          title: `Stock bas : ${p.name}`,
          detail: `Plus que ${p.stock} en stock${context}.`,
        });
      } else {
        resolve(key, `De nouveau ${p.stock} en stock.`);
      }
    }
  }

  let recoFailures = 0;
  /** À chaque tour de l'envoi au service de recommandation. */
  function recoHealth(result: { ok: true } | { ok: false; reason: string }) {
    const key = 'reco:down';
    if (result.ok) {
      recoFailures = 0;
      resolve(key, 'Le service répond de nouveau ; les événements en attente sont partis.');
      return;
    }
    recoFailures += 1;
    if (recoFailures < RECO_DOWN_AFTER) return;
    const { n } = db.prepare("SELECT COUNT(*) AS n FROM events WHERE forwarded_at IS NULL AND type != 'feature_used'").get() as { n: number };
    raise({
      key,
      kind: 'reco_down',
      severity: 'critical',
      audience: 'manager',
      title: 'Service de recommandation injoignable',
      detail: `Raison : ${result.reason}. ${n} événement${n > 1 ? 's' : ''} en attente d'envoi, rien n'est perdu. La boutique fonctionne sans suggestions personnalisées.`,
    });
  }

  /** Événements refusés par le service : une alerte par heure, avec le total. */
  function eventsRejected(count: number, reason: string) {
    if (count <= 0) return;
    const hour = now().toISOString().slice(0, 13);
    const open = openByKey.get(`rejected:${hour}`) as AlertRow | undefined;
    const total = (open?.count ?? 0) + count;
    raise({
      key: `rejected:${hour}`,
      kind: 'events_rejected',
      severity: 'warning',
      audience: 'manager',
      title: `${total} événement${total > 1 ? 's' : ''} refusé${total > 1 ? 's' : ''} par le service`,
      detail: `Dernière raison : ${reason}. Détail dans « Flux de données ».`,
      increment: count,
    });
  }

  /** Paiement remboursable ou réglé : alerte ouverte ou fermée selon son état. */
  function paymentChanged(p: { id: string; status: string; failure: string | null; total_bells: number }) {
    const key = `payment:${p.id}`;
    if (p.status === 'refund_failed') {
      raise({
        key,
        kind: 'payment_refund',
        severity: 'critical',
        audience: 'all',
        title: `Paiement à rembourser : ${p.total_bells} clochettes`,
        detail: `${p.failure ?? ''} Le remboursement automatique a échoué : à faire dans le tableau de bord Stripe (paiement ${p.id}).`.trim(),
      });
    } else if (p.status !== 'pending') {
      resolve(key, p.status === 'paid' ? 'Webhook reçu, commande confirmée.' : undefined);
    }
  }

  /** Paiements revenus de Stripe depuis plus de NO_WEBHOOK_MINUTES sans webhook (appelé chaque minute). */
  function checkPayments() {
    const limit = new Date(now().getTime() - NO_WEBHOOK_MINUTES * 60_000).toISOString();
    const stuck = db
      .prepare("SELECT id, total_bells, returned_at FROM payments WHERE status = 'pending' AND returned_at IS NOT NULL AND returned_at <= ?")
      .all(limit) as { id: string; total_bells: number; returned_at: string }[];
    for (const p of stuck) {
      raise({
        key: `payment:${p.id}`,
        kind: 'payment_no_webhook',
        severity: 'warning',
        audience: 'all',
        title: `Paiement sans confirmation de Stripe : ${p.total_bells} clochettes`,
        detail: `Le villageois est revenu de Stripe à ${time(p.returned_at)}, mais aucun webhook n'est arrivé (paiement ${p.id}). En local, vérifiez que « stripe listen » tourne.`,
      });
    }
  }

  let timer: NodeJS.Timeout | null = null;
  return {
    raise,
    resolve,
    list,
    acknowledge,
    checkStock,
    recoHealth,
    eventsRejected,
    paymentChanged,
    checkPayments,
    start(intervalMs = 30_000) {
      if (timer) return;
      timer = setInterval(checkPayments, intervalMs).unref();
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
    },
  };
}

export type AlertService = ReturnType<typeof createAlertService>;
