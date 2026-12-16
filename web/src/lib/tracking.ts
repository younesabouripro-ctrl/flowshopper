import { createEventQueue, type EventQueue } from './events';

const SESSION_KEY = 'flowshopper.session_id';

/** Identifiant de session, propre à l'onglet. Aucune donnée personnelle. */
export function getSessionId(storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeSessionStorage()): string {
  try {
    const existing = storage?.getItem(SESSION_KEY);
    if (existing) return existing;
    const id = newId();
    storage?.setItem(SESSION_KEY, id);
    return id;
  } catch {
    return newId();
  }
}

function safeSessionStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `s-${Date.now()}-${Math.random().toString(36).slice(2)}`;

let queue: EventQueue | null = null;
let currentUser: string | null = null;

export type Purpose = 'personalization' | 'analytics';
export type ConsentChoice = Record<Purpose, boolean>;

/** null : le villageois n'a pas encore choisi. Rien ne part tant qu'il n'a pas choisi. */
let consent: ConsentChoice | null = null;

/** Consentement nécessaire pour un type d'événement ; null = aucun (exécution de la commande). */
export function purposeOf(type: string): Purpose | null {
  if (type === 'feature_used') return 'analytics';
  if (type === 'order_placed') return null;
  return 'personalization';
}

/** Appelé par le bandeau et les réglages : un consentement retiré vide aussi la file de ses événements. */
export function setTrackingConsent(next: ConsentChoice | null) {
  consent = next;
  queue?.discard((e) => {
    const purpose = purposeOf(e.type);
    return purpose !== null && !next?.[purpose];
  });
}

/** Appelé par la connexion : les événements suivants portent l'identifiant du villageois. */
export function setTrackingUser(id: string | null) {
  currentUser = id;
}

function getQueue(): EventQueue {
  if (!queue) {
    queue = createEventQueue({ endpoint: '/api/events' });
    queue.start();
  }
  return queue;
}

/** Ajoute un événement à la file, seulement si le consentement correspondant est donné (sinon il est oublié). */
export function track(type: string, data: Record<string, unknown> = {}) {
  const purpose = purposeOf(type);
  if (purpose !== null && !consent?.[purpose]) return;
  getQueue().track({
    type,
    session_id: getSessionId(),
    occurred_at: new Date().toISOString(),
    user_id: currentUser,
    ...data,
  });
}

/** Statistiques d'usage (analytics produit) : gardées sur le site, jamais envoyées au service de recommandation. */
export type TrackedFeature =
  | 'usual_basket_add_all'
  | 'replace_by'
  | 'search'
  | 'category_filter'
  | 'preferences_saved'
  | 'budget_set'
  | 'budget_replace';
export const trackFeature = (name: TrackedFeature) => track('feature_used', { feature_name: name });
