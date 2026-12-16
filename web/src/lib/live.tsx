import { createContext, type ReactNode, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './auth';

/**
 * Temps réel (CONTRACT.md §7) : une connexion WebSocket vers /ws, rouverte toute seule après une coupure
 * (attente 1 s, 2 s, 4 s… jusqu'à 30 s, et tout de suite quand le réseau revient). Après une coupure,
 * les composants reçoivent « resync » et rechargent ce qu'ils affichent, car des messages ont pu être manqués.
 */
export type LiveStatus = 'connecting' | 'open' | 'closed';
type Handler = (data: Record<string, unknown>) => void;

interface LiveState {
  status: LiveStatus;
  subscribe(type: string, handler: Handler): () => void;
}

const LiveContext = createContext<LiveState | null>(null);

export const MAX_RETRY_MS = 30_000;
/** Attente avant le n-ième nouvel essai, avec un peu de hasard pour que tous les navigateurs ne reviennent pas ensemble. */
export const retryDelay = (attempt: number, random = Math.random) => Math.min(MAX_RETRY_MS, 1000 * 2 ** attempt) * (0.8 + random() * 0.4);

export function LiveProvider({ children }: { children: ReactNode }) {
  const { account } = useAuth();
  const listeners = useRef(new Map<string, Set<Handler>>());
  const [status, setStatus] = useState<LiveStatus>('connecting');
  // Se reconnecter quand le compte change : le serveur lit le compte à l'ouverture de la connexion.
  const who = account === undefined ? undefined : (account?.id ?? 'visiteur');

  useEffect(() => {
    if (who === undefined || typeof WebSocket === 'undefined') return;
    const emit = (type: string, data: Record<string, unknown>) => listeners.current.get(type)?.forEach((h) => h(data));
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let attempt = 0;
    let opened = false;
    let stopped = false;

    const connect = () => {
      clearTimeout(timer);
      setStatus('connecting');
      const url = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}/ws`;
      const ws = new WebSocket(url);
      socket = ws;
      ws.onopen = () => {
        const afterDrop = opened;
        opened = true;
        attempt = 0;
        setStatus('open');
        if (afterDrop) emit('resync', {});
      };
      ws.onmessage = (e) => {
        try {
          const message = JSON.parse(String(e.data)) as { type: string; data: Record<string, unknown> };
          emit(message.type, message.data ?? {});
        } catch {
          /* message illisible : ignoré */
        }
      };
      ws.onclose = () => {
        if (stopped || socket !== ws) return;
        setStatus('closed');
        timer = setTimeout(connect, retryDelay(attempt));
        attempt += 1;
      };
    };
    const online = () => {
      if (socket?.readyState !== WebSocket.OPEN) connect();
    };

    connect();
    window.addEventListener('online', online);
    return () => {
      stopped = true;
      clearTimeout(timer);
      window.removeEventListener('online', online);
      socket?.close();
    };
  }, [who]);

  const value: LiveState = {
    status,
    subscribe(type, handler) {
      const set = listeners.current.get(type) ?? new Set();
      set.add(handler);
      listeners.current.set(type, set);
      return () => set.delete(handler);
    },
  };
  return <LiveContext.Provider value={value}>{children}</LiveContext.Provider>;
}

/** Appelle `handler` à chaque message du canal (stock:updated, recommendations:stale, backoffice:updated, resync…). */
export function useLive(type: string, handler: Handler) {
  const ctx = useContext(LiveContext);
  const latest = useRef(handler);
  latest.current = handler;
  useEffect(() => ctx?.subscribe(type, (d) => latest.current(d)), [ctx, type]);
}

export function useLiveStatus(): LiveStatus {
  return useContext(LiveContext)?.status ?? 'closed';
}
