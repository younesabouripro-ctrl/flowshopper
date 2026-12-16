/**
 * File d'envoi des événements, par lots.
 * - ne bloque jamais la navigation (rien n'est attendu par l'interface) ;
 * - envoie un lot toutes les `flushIntervalMs` ou dès que `maxBatch` événements sont en attente ;
 * - à la fermeture ou au masquage de la page, vide la file avec navigator.sendBeacon ;
 * - si l'envoi échoue, garde les événements pour le prochain essai (dans la limite de `maxQueue`) ;
 * - ne lève jamais d'erreur : le site continue de marcher si la collecte est en panne.
 */
export interface QueuedEvent {
  type: string;
  session_id: string;
  occurred_at: string;
  [key: string]: unknown;
}

export interface EventQueueOptions {
  endpoint: string;
  maxBatch?: number;
  flushIntervalMs?: number;
  maxQueue?: number;
  fetchImpl?: typeof fetch;
  beacon?: ((url: string, data: BodyInit) => boolean) | null;
  target?: Pick<Window, 'addEventListener' | 'removeEventListener'>;
  isHidden?: () => boolean;
}

export function createEventQueue(options: EventQueueOptions) {
  const {
    endpoint,
    maxBatch = 20,
    flushIntervalMs = 5000,
    maxQueue = 500,
    fetchImpl = (...args: Parameters<typeof fetch>) => fetch(...args),
    beacon = typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function'
      ? navigator.sendBeacon.bind(navigator)
      : null,
    target = typeof window !== 'undefined' ? window : undefined,
    isHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden',
  } = options;

  let queue: QueuedEvent[] = [];
  let inFlight = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const requeue = (batch: QueuedEvent[]) => {
    // Les plus anciens sont abandonnés en premier si la file déborde.
    queue = [...batch, ...queue].slice(-maxQueue);
  };

  async function flush(): Promise<void> {
    if (inFlight || queue.length === 0) return;
    inFlight = true;
    const batch = queue.splice(0, maxBatch);
    try {
      const res = await fetchImpl(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: batch }),
        keepalive: true,
      });
      // 4xx = lot refusé par le serveur : le renvoyer ne servirait à rien.
      if (!res.ok && res.status >= 500) requeue(batch);
    } catch {
      requeue(batch);
    } finally {
      inFlight = false;
    }
  }

  /** Envoi de la dernière chance, quand la page se ferme. */
  function flushOnExit() {
    while (queue.length > 0) {
      const batch = queue.splice(0, maxBatch);
      const body = JSON.stringify({ events: batch });
      // text/plain : type « simple », accepté par sendBeacon dans tous les navigateurs.
      const sent = beacon ? beacon(endpoint, new Blob([body], { type: 'text/plain;charset=UTF-8' })) : false;
      if (!sent) {
        fetchImpl(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body,
          keepalive: true,
        }).catch(() => undefined);
      }
    }
  }

  const onVisibilityChange = () => {
    if (isHidden()) flushOnExit();
  };

  function track(event: QueuedEvent) {
    queue.push(event);
    if (queue.length > maxQueue) queue.shift();
    if (queue.length >= maxBatch) void flush();
  }

  /** Retire de la file les événements qui ne doivent plus partir (consentement retiré). */
  function discard(predicate: (event: QueuedEvent) => boolean) {
    queue = queue.filter((e) => !predicate(e));
  }

  function start() {
    if (timer) return;
    timer = setInterval(() => void flush(), flushIntervalMs);
    target?.addEventListener('pagehide', flushOnExit);
    target?.addEventListener('visibilitychange', onVisibilityChange);
  }

  function stop() {
    if (timer) clearInterval(timer);
    timer = null;
    target?.removeEventListener('pagehide', flushOnExit);
    target?.removeEventListener('visibilitychange', onVisibilityChange);
  }

  return { track, flush, flushOnExit, discard, start, stop, size: () => queue.length };
}

export type EventQueue = ReturnType<typeof createEventQueue>;
