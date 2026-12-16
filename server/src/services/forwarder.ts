import type { DB } from '../db/database.js';
import { CONSENT_VERSION } from './consents.js';

/**
 * Envoi des événements du site au service de recommandation (CONTRACT.md §4), en arrière-plan.
 * Chaque événement attend en base (forwarded_at vide) jusqu'à ce que le service le reçoive :
 * une panne ne perd rien, et la boutique n'attend jamais cet envoi.
 */
export interface ForwarderOptions {
  baseUrl: string;
  intervalMs?: number;
  /** Attente maximale entre deux essais quand le service ne répond pas. */
  maxIntervalMs?: number;
  timeoutMs?: number;
  batchSize?: number;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  /** Appelé quand des données affichées par le back-office changent (envoi, rejet, rupture signalée). */
  onChange?: (views: ('flow' | 'sales')[]) => void;
  /** À chaque tour : le service a-t-il répondu ? (alerte « service injoignable » du back-office) */
  onHealth?: (result: { ok: true } | { ok: false; reason: string }) => void;
  /** Événements refusés par le service, avec la dernière raison (alerte du back-office). */
  onRejected?: (count: number, reason: string) => void;
  log?: (message: string) => void;
}

export type FlushResult =
  | { status: 'idle' }
  | { status: 'sent'; sent: number; rejected: number }
  | { status: 'failed'; reason: string };

/** Champs définis par le contrat ; le reste (ajouté par un navigateur, par exemple) n'est pas transmis. */
const CONTRACT_FIELDS = [
  'type', 'session_id', 'occurred_at', 'user_id', 'simulated', 'product_id', 'query', 'result_count',
  'quantity', 'source', 'order_id', 'lines', 'feature', 'product_ids', 'position',
] as const;
// Les préférences d'un villageois ne partent qu'avec son consentement à la personnalisation (voir pendingPrefs).

/** Prépare un événement pour le service. Un identifiant de l'équipe de Nook n'est jamais envoyé (§6). */
export function toServiceEvent(payload: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of CONTRACT_FIELDS) if (payload[field] !== undefined) out[field] = payload[field];
  if (typeof out.user_id === 'string' && !/^V-\d{4,}$/.test(out.user_id)) out.user_id = null;
  return out;
}

/** Raisons d'échec en mots simples, pour l'alerte du back-office. */
const REASONS: Record<string, string> = {
  timeout: 'pas de réponse en 2 s',
  unavailable: 'connexion impossible',
  warming_up: 'service en cours de démarrage',
  http_503: 'service indisponible',
  http_500: 'erreur du service',
  internal_error: 'erreur du service',
};

export function createEventForwarder(db: DB, opts: ForwarderOptions) {
  const intervalMs = opts.intervalMs ?? 5000;
  const maxIntervalMs = opts.maxIntervalMs ?? 60_000;
  const batchSize = Math.min(opts.batchSize ?? 100, 100); // 100 maximum par lot (§4)
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? (() => new Date());
  const enabled = opts.baseUrl !== '';

  // Jamais les analytics (feature_used), et jamais un compte sans consentement à la personnalisation en vigueur.
  // Exception : order_placed (exécution de la commande, sans consentement) part toujours, mais sans user_id
  // si le villageois a refusé la personnalisation : le service compte la vente sans savoir qui a acheté.
  const pending = db.prepare(`
    SELECT id, payload, (user_id IS NULL OR simulated = 1 OR EXISTS (
        SELECT 1 FROM consents c WHERE c.account_id = e.user_id AND c.personalization = 1 AND c.version = @version)) AS personal
    FROM events e
    WHERE forwarded_at IS NULL AND type != 'feature_used'
      AND (type = 'order_placed' OR user_id IS NULL OR simulated = 1 OR EXISTS (
        SELECT 1 FROM consents c WHERE c.account_id = e.user_id AND c.personalization = 1 AND c.version = @version))
    ORDER BY id LIMIT @limit`);
  const markSent = db.prepare('UPDATE events SET forwarded_at = ?, forward_error = ? WHERE id = ?');

  const pendingPrefs = db.prepare(
    `SELECT id, declared_diets, declared_allergens, favorite_categories FROM villagers v
     WHERE prefs_pending = 1 AND (@id IS NULL OR id = @id)
       AND EXISTS (SELECT 1 FROM consents c WHERE c.account_id = v.id AND c.personalization = 1 AND c.version = @version)
     LIMIT 20`,
  );
  const prefsSent = db.prepare('UPDATE villagers SET prefs_pending = 0 WHERE id = ? AND declared_diets = ? AND declared_allergens = ? AND favorite_categories = ?');

  let timer: NodeJS.Timeout | null = null;
  let delay = intervalMs;
  let busy = false;

  /** Envoie un lot. Exporté pour les tests ; en production, c'est la minuterie qui l'appelle. */
  async function flushOnce(): Promise<FlushResult> {
    if (!enabled || busy) return { status: 'idle' };
    const rows = pending.all({ version: CONSENT_VERSION, limit: batchSize }) as { id: number; payload: string; personal: number }[];
    if (rows.length === 0) return { status: 'idle' };
    busy = true;
    try {
      const events = rows.map((r) => {
        const event = toServiceEvent(JSON.parse(r.payload));
        return r.personal ? event : { ...event, user_id: null };
      });
      let res: Response;
      try {
        res = await fetchImpl(`${opts.baseUrl}/events`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ events }),
          signal: AbortSignal.timeout(opts.timeoutMs ?? 2000),
        });
      } catch (err) {
        const name = (err as Error)?.name;
        return { status: 'failed', reason: name === 'TimeoutError' || name === 'AbortError' ? 'timeout' : 'unavailable' };
      }
      const body = (await res.json().catch(() => null)) as
        | { rejected?: { index: number; reason: string }[]; error?: { code?: string; message?: string } }
        | null;

      // Le lot entier est refusé (400) : le renvoyer tel quel échouerait toujours, on le marque avec la raison.
      if (res.status === 400) {
        const reason = `lot refusé : ${body?.error?.message ?? 'paramètre invalide'}`;
        const at = now().toISOString();
        db.transaction(() => rows.forEach((r) => markSent.run(at, reason, r.id)))();
        opts.onChange?.(['flow']);
        opts.onRejected?.(rows.length, reason);
        return { status: 'sent', sent: 0, rejected: rows.length };
      }
      // Panne, démarrage (503), erreur (500)… : rien n'est marqué, on réessaiera.
      if (!res.ok) return { status: 'failed', reason: body?.error?.code ?? `http_${res.status}` };

      // Accepté (202) : tout est marqué ; un événement rejeté par le service n'est pas renvoyé (§4).
      const reasons = new Map((body?.rejected ?? []).map((r) => [r.index, r.reason]));
      const at = now().toISOString();
      db.transaction(() => rows.forEach((r, i) => markSent.run(at, reasons.get(i) ?? null, r.id)))();
      opts.onChange?.(['flow']);
      if (reasons.size > 0) opts.onRejected?.(reasons.size, [...reasons.values()].at(-1)!);
      return { status: 'sent', sent: rows.length - reasons.size, rejected: reasons.size };
    } finally {
      busy = false;
    }
  }

  /**
   * Envoie au service les préférences modifiées sur le site (PUT /villagers/{id}/preferences, §6).
   * En panne, elles restent « à envoyer » et repartent au prochain passage. Rend false si le service n'a pas répondu.
   */
  async function syncPreferences(villagerId?: string, timeoutMs = opts.timeoutMs ?? 2000): Promise<boolean> {
    if (!enabled) return false;
    const rows = pendingPrefs.all({ id: villagerId ?? null, version: CONSENT_VERSION }) as {
      id: string;
      declared_diets: string;
      declared_allergens: string;
      favorite_categories: string;
    }[];
    for (const r of rows) {
      let res: Response;
      try {
        res = await fetchImpl(`${opts.baseUrl}/villagers/${encodeURIComponent(r.id)}/preferences`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            declared_diets: JSON.parse(r.declared_diets),
            declared_allergens: JSON.parse(r.declared_allergens),
            favorite_categories: JSON.parse(r.favorite_categories),
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        return false;
      }
      if (res.status >= 500) return false;
      if (res.status === 400) opts.log?.(`Préférences de ${r.id} refusées par le service (400) : non renvoyées`);
      // Marquées envoyées seulement si elles n'ont pas changé entre-temps.
      prefsSent.run(r.id, r.declared_diets, r.declared_allergens, r.favorite_categories);
    }
    return true;
  }

  const pendingErasures = db.prepare('SELECT villager_id FROM erasures WHERE (@id IS NULL OR villager_id = @id) LIMIT 20');
  const erasureDone = db.prepare('DELETE FROM erasures WHERE villager_id = ?');

  /**
   * Droit à l'effacement côté service (DELETE /villagers/{id}, CONTRACT.md §6). La demande reste en base
   * jusqu'à ce que le service réponde 204 (ou 404 : il ne connaissait pas ce villageois). Rend false en panne.
   */
  async function syncErasures(villagerId?: string, timeoutMs = opts.timeoutMs ?? 2000): Promise<boolean> {
    if (!enabled) return false;
    const rows = pendingErasures.all({ id: villagerId ?? null }) as { villager_id: string }[];
    for (const r of rows) {
      let res: Response;
      try {
        res = await fetchImpl(`${opts.baseUrl}/villagers/${encodeURIComponent(r.villager_id)}`, {
          method: 'DELETE',
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        return false;
      }
      if (res.status === 204 || res.status === 200 || res.status === 404) erasureDone.run(r.villager_id);
      else return false;
    }
    return true;
  }

  // Ruptures : un produit passé à 0 (ou revenu en stock après une rupture) est signalé au service (PUT /stock/{id}, §6).
  const stockChanges = db.prepare(`
    SELECT p.id, p.stock FROM products p LEFT JOIN stock_reports r ON r.product_id = p.id
    WHERE (p.stock <= 0 AND (r.product_id IS NULL OR r.stock > 0)) OR (p.stock > 0 AND r.stock <= 0)
    LIMIT 50`);
  const stockReported = db.prepare(`
    INSERT INTO stock_reports (product_id, stock, reported_at) VALUES (?, ?, ?)
    ON CONFLICT(product_id) DO UPDATE SET stock = excluded.stock, reported_at = excluded.reported_at`);

  /** Rend false si le service n'a pas répondu (les signalements restants repartiront au passage suivant). */
  async function syncStock(timeoutMs = opts.timeoutMs ?? 2000): Promise<boolean> {
    if (!enabled) return false;
    const rows = stockChanges.all() as { id: string; stock: number }[];
    for (const r of rows) {
      const stock = Math.max(r.stock, 0);
      let res: Response;
      try {
        res = await fetchImpl(`${opts.baseUrl}/stock/${encodeURIComponent(r.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ stock }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch {
        return false;
      }
      if (res.status >= 500) return false;
      // 204 : reçu ; 404 (produit inconnu du service) ou 400 : noté quand même, pour ne pas le renvoyer sans fin.
      stockReported.run(r.id, stock, now().toISOString());
    }
    if (rows.length > 0) opts.onChange?.(['sales']);
    return true;
  }

  async function tick() {
    // Effacements d'abord, puis préférences (elles changent ce que le service recommande), puis les événements.
    const erasuresOk = await syncErasures();
    const stockOk = await syncStock();
    const prefsOk = await syncPreferences();
    const result = await flushOnce();
    const failed = result.status === 'failed' || !prefsOk || !erasuresOk || !stockOk;
    if (failed) {
      // Le service ne répond pas : on espace les essais (5 s, 10 s, 20 s… jusqu'à 1 min).
      delay = Math.min(delay * 2, maxIntervalMs);
      const reason = result.status === 'failed' ? result.reason : !erasuresOk ? 'effacement non transmis' : !stockOk ? 'ruptures non signalées' : 'préférences non envoyées';
      opts.log?.(`Événements non envoyés au service (${reason}), nouvel essai dans ${Math.round(delay / 1000)} s`);
      opts.onHealth?.({ ok: false, reason: REASONS[reason] ?? reason });
    } else {
      delay = intervalMs;
      opts.onHealth?.({ ok: true });
    }
    // Un lot plein : il en reste sûrement, on enchaîne sans attendre.
    const full = result.status === 'sent' && result.sent + result.rejected === batchSize;
    if (timer !== null) timer = setTimeout(tick, full ? 0 : delay).unref();
  }

  return {
    enabled,
    flushOnce,
    syncPreferences,
    syncErasures,
    syncStock,
    start() {
      if (!enabled || timer !== null) return;
      timer = setTimeout(tick, intervalMs).unref();
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

export type EventForwarder = ReturnType<typeof createEventForwarder>;
