import type { DB } from '../db/database.js';
import { purposeOf, type Purpose } from './consents.js';

/**
 * Format provisoire des événements.
 * Un lot = { events: Event[] }, envoyé par fetch (keepalive) ou sendBeacon.
 */
export const EVENT_TYPES = [
  'product_viewed',
  'search_performed',
  'cart_item_added',
  'cart_item_removed',
  'recommendation_shown',
  'recommendation_clicked',
  'recommendation_dismissed',
  'feature_used', // analytics produit : gardé sur le site, jamais envoyé au service
] as const;

/** Fonctionnalités suivies par les analytics produit (événement feature_used). */
export const TRACKED_FEATURES = [
  'usual_basket_add_all',
  'replace_by',
  'search',
  'category_filter',
  'preferences_saved',
  'budget_set',
  'budget_replace',
] as const;
const RECO_FEATURES = ['popular', 'usual', 'buy_again', 'similar', 'picked_for_you', 'cold_start'];
export type EventType = (typeof EVENT_TYPES)[number];

export interface SiteEvent {
  type: EventType;
  session_id: string;
  occurred_at: string; // ISO 8601
  user_id?: string | null;
  product_id?: string;
  query?: string;
  result_count?: number;
  quantity?: number;
  source?: string;
  feature?: string;
  product_ids?: string[];
  position?: number;
  feature_name?: string;
  simulated?: boolean;
}

export const MAX_BATCH_SIZE = 100;

export type Validation = { ok: true; event: SiteEvent } | { ok: false; reason: string };

const isNonEmptyString = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

export function validateEvent(raw: unknown): Validation {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return { ok: false, reason: "l'événement doit être un objet JSON" };
  }
  const e = raw as Record<string, unknown>;
  if (!EVENT_TYPES.includes(e.type as EventType)) {
    return { ok: false, reason: `type inconnu : ${String(e.type)}` };
  }
  if (!isNonEmptyString(e.session_id)) return { ok: false, reason: 'session_id manquant' };
  if (!isNonEmptyString(e.occurred_at) || Number.isNaN(Date.parse(e.occurred_at))) {
    return { ok: false, reason: 'occurred_at manquant ou invalide (ISO 8601 attendu)' };
  }
  if (e.user_id !== undefined && e.user_id !== null && !isNonEmptyString(e.user_id)) {
    return { ok: false, reason: 'user_id invalide' };
  }
  if (e.simulated !== undefined && typeof e.simulated !== 'boolean') {
    return { ok: false, reason: 'simulated doit être un booléen' };
  }
  if (e.type === 'product_viewed' && !isNonEmptyString(e.product_id)) {
    return { ok: false, reason: 'product_id manquant pour product_viewed' };
  }
  if ((e.type === 'cart_item_added' || e.type === 'cart_item_removed') && !isNonEmptyString(e.product_id)) {
    return { ok: false, reason: `product_id manquant pour ${e.type}` };
  }
  if (
    (e.type === 'cart_item_added' || e.type === 'cart_item_removed') &&
    (!Number.isInteger(e.quantity) || (e.quantity as number) < 1)
  ) {
    return { ok: false, reason: 'quantity doit être un entier positif' };
  }
  if (String(e.type).startsWith('recommendation_') && !RECO_FEATURES.includes(e.feature as string)) {
    return { ok: false, reason: `feature inconnue : ${String(e.feature)}` };
  }
  if (
    e.type === 'recommendation_shown' &&
    (!Array.isArray(e.product_ids) || e.product_ids.length === 0 || !e.product_ids.every(isNonEmptyString))
  ) {
    return { ok: false, reason: 'product_ids doit être une liste non vide pour recommendation_shown' };
  }
  if (e.type === 'recommendation_clicked' || e.type === 'recommendation_dismissed') {
    if (!isNonEmptyString(e.product_id)) return { ok: false, reason: `product_id manquant pour ${e.type}` };
    if (!Number.isInteger(e.position) || (e.position as number) < 1) {
      return { ok: false, reason: 'position doit être un entier à partir de 1' };
    }
  }
  if (e.type === 'feature_used' && !TRACKED_FEATURES.includes(e.feature_name as (typeof TRACKED_FEATURES)[number])) {
    return { ok: false, reason: `feature_name inconnu : ${String(e.feature_name)}` };
  }
  if (e.type === 'search_performed' && typeof e.query !== 'string') {
    return { ok: false, reason: 'query manquant pour search_performed' };
  }
  if (e.type === 'search_performed' && e.result_count !== undefined && (!Number.isInteger(e.result_count) || (e.result_count as number) < 0)) {
    return { ok: false, reason: 'result_count doit être un entier positif ou nul' };
  }
  return { ok: true, event: e as unknown as SiteEvent };
}

export interface BatchResult {
  accepted: number;
  rejected: { index: number; reason: string }[];
}

/**
 * Vérifie le consentement d'un compte pour une finalité. Sans vérificateur (tests), tout est accepté.
 * Un visiteur (user_id vide) n'a pas de compte : son choix est appliqué par le navigateur.
 */
export type ConsentCheck = (userId: string, purpose: Purpose) => boolean;

/**
 * `sessionUser` : compte de la session qui envoie le lot. S'il existe, il remplace le user_id écrit par le navigateur
 * (une page ouverte directement envoie ses premiers événements avant de savoir qui est connecté).
 */
export function storeBatch(
  db: DB,
  body: unknown,
  now = new Date(),
  allows?: ConsentCheck,
  sessionUser?: string | null,
  /** Session du simulateur : ses événements sont marqués simulés et suivent les consentements du profil simulé. */
  simulatedSession?: Record<Purpose, boolean> | null,
): BatchResult {
  const receivedAt = now.toISOString();
  const rejectStmt = db.prepare('INSERT INTO rejected_events (received_at, raw, reason) VALUES (?, ?, ?)');

  const events = (body as { events?: unknown })?.events;
  if (!Array.isArray(events)) {
    const reason = 'le corps doit être { "events": [...] }';
    rejectStmt.run(receivedAt, JSON.stringify(body ?? null), reason);
    return { accepted: 0, rejected: [{ index: -1, reason }] };
  }
  if (events.length > MAX_BATCH_SIZE) {
    const reason = `lot trop grand (${events.length} > ${MAX_BATCH_SIZE})`;
    rejectStmt.run(receivedAt, JSON.stringify({ count: events.length }), reason);
    return { accepted: 0, rejected: [{ index: -1, reason }] };
  }

  const insert = db.prepare(`
    INSERT INTO events (received_at, occurred_at, type, session_id, user_id, product_id, payload, simulated)
    VALUES (@received_at, @occurred_at, @type, @session_id, @user_id, @product_id, @payload, @simulated)
  `);
  const result: BatchResult = { accepted: 0, rejected: [] };

  db.transaction(() => {
    events.forEach((raw, index) => {
      const v = validateEvent(raw);
      if (!v.ok) {
        rejectStmt.run(receivedAt, JSON.stringify(raw), v.reason);
        result.rejected.push({ index, reason: v.reason });
        return;
      }
      const e = {
        ...v.event,
        ...(sessionUser ? { user_id: sessionUser } : {}),
        ...(simulatedSession ? { simulated: true } : {}),
      };
      const purpose = purposeOf(e.type);
      const allowed = !purpose || (simulatedSession ? simulatedSession[purpose] : !allows || !e.user_id || allows(e.user_id, purpose));
      if (!allowed) {
        // Sans consentement, on ne garde pas le contenu : seulement le type et la raison.
        const reason = `consentement « ${purpose === 'analytics' ? 'statistiques' : 'personnalisation'} » absent pour ${e.user_id}`;
        rejectStmt.run(receivedAt, JSON.stringify({ type: e.type }), reason);
        result.rejected.push({ index, reason });
        return;
      }
      insert.run({
        received_at: receivedAt,
        occurred_at: e.occurred_at,
        type: e.type,
        session_id: e.session_id,
        user_id: e.user_id ?? null,
        product_id: e.product_id ?? null,
        payload: JSON.stringify(e),
        simulated: e.simulated ? 1 : 0,
      });
      result.accepted += 1;
    });
  })();

  return result;
}

export function eventStats(db: DB) {
  const byType = db.prepare('SELECT type, COUNT(*) AS n FROM events GROUP BY type').all() as { type: string; n: number }[];
  const rejected = (db.prepare('SELECT COUNT(*) AS n FROM rejected_events').get() as { n: number }).n;
  const last = db
    .prepare('SELECT type, product_id, occurred_at, received_at FROM events ORDER BY id DESC LIMIT 10')
    .all();
  const forwarding = db
    .prepare(
      `SELECT
         SUM(forwarded_at IS NOT NULL AND forward_error IS NULL) AS sent,
         SUM(forwarded_at IS NULL) AS pending,
         SUM(forward_error IS NOT NULL) AS rejected
       FROM events WHERE type != 'feature_used'`,
    )
    .get() as { sent: number | null; pending: number | null; rejected: number | null };
  const lastForwardErrors = db
    .prepare('SELECT type, forward_error AS reason FROM events WHERE forward_error IS NOT NULL ORDER BY id DESC LIMIT 5')
    .all();
  return {
    accepted: byType.reduce((s, r) => s + r.n, 0),
    rejected,
    byType: Object.fromEntries(byType.map((r) => [r.type, r.n])),
    last,
    // Envoi au service de recommandation : envoyés, en attente, refusés par le service (avec les dernières raisons)
    forwarding: {
      sent: forwarding.sent ?? 0,
      pending: forwarding.pending ?? 0,
      rejectedByService: forwarding.rejected ?? 0,
      lastRejections: lastForwardErrors,
    },
  };
}
