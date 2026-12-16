import type { Account } from './auth.js';

/**
 * Temps réel (CONTRACT.md §7) : le serveur du site pousse des messages aux navigateurs connectés en WebSocket.
 * Un message = { "type": canal, "data": contenu }. Le service de recommandation n'y participe pas.
 */
export type LiveChannel =
  | 'stock:updated'
  | 'order:confirmed'
  | 'payment:updated'
  | 'recommendations:stale'
  | 'backoffice:updated'
  | 'alert:changed'
  | 'cart:updated';

/** Vues du back-office qu'un changement concerne. */
export type BackofficeView = 'sales' | 'villagers' | 'flow' | 'recommendations';

export interface LiveSocket {
  send(data: string): void;
  readyState: number;
}

interface Client {
  socket: LiveSocket;
  account: Account | null;
}

const OPEN = 1;

export function createLiveHub(opts: { backofficeDelayMs?: number } = {}) {
  const clients = new Set<Client>();
  const delay = opts.backofficeDelayMs ?? 2000;
  let pendingViews = new Set<BackofficeView>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  function send(filter: (c: Client) => boolean, type: LiveChannel, data: unknown) {
    const message = JSON.stringify({ type, data });
    let count = 0;
    for (const c of clients) {
      if (c.socket.readyState !== OPEN || !filter(c)) continue;
      try {
        c.socket.send(message);
        count += 1;
      } catch {
        /* connexion en train de se fermer : elle sera retirée à sa fermeture */
      }
    }
    return count;
  }

  function flushBackoffice() {
    timer = null;
    if (pendingViews.size === 0) return;
    const views = [...pendingViews];
    pendingViews = new Set();
    send((c) => c.account?.role === 'staff', 'backoffice:updated', { views, at: new Date().toISOString() });
  }

  return {
    add(socket: LiveSocket, account: Account | null) {
      const client = { socket, account };
      clients.add(client);
      return () => clients.delete(client);
    },
    size: () => clients.size,

    /** Stock d'un produit changé (paiement confirmé) : tous les navigateurs mettent à jour fiches et cartes. */
    stock(productId: string, stock: number) {
      return send(() => true, 'stock:updated', { product_id: productId, stock });
    },
    /** Commande confirmée par le webhook de paiement : prévient le villageois concerné. */
    orderConfirmed(villagerId: string, orderId: string) {
      return send((c) => c.account?.id === villagerId, 'order:confirmed', { order_id: orderId });
    },
    /** État d'un paiement changé (webhook Stripe) : la page de retour du paiement du villageois se met à jour. */
    payment(villagerId: string, data: { payment_id: string; status: string; order_id: string | null }) {
      return send((c) => c.account?.id === villagerId, 'payment:updated', data);
    },
    /**
     * Alerte du back-office ouverte, aggravée, mise à jour ou fermée : à l'équipe de Nook seulement,
     * et au gérant seul pour une alerte « manager » (service, flux de données).
     */
    alert(data: { id: number; change: 'new' | 'updated' | 'resolved'; severity: string; title: string }, audience: 'all' | 'manager') {
      return send(
        (c) => c.account?.role === 'staff' && (audience === 'all' || (c.account.staffRole ?? 'manager') === 'manager'),
        'alert:changed',
        data,
      );
    },
    /** Panier partagé modifié : à tous ses membres (tous leurs onglets), avec qui l'a modifié. */
    cart(villagerIds: string[], data: { by: string; change: 'items' | 'members' | 'paid' | 'closed' }) {
      const ids = new Set(villagerIds);
      return send((c) => c.account !== null && ids.has(c.account.id), 'cart:updated', data);
    },
    /** Les suggestions d'un villageois ont changé (préférences, consentement, commande) : ses blocs se rechargent. */
    stale(villagerId: string, features: string[]) {
      return send((c) => c.account?.id === villagerId, 'recommendations:stale', { features });
    },
    /**
     * Le back-office doit se rafraîchir. Regroupé : au plus un message toutes les `backofficeDelayMs`,
     * quelle que soit l'activité (le simulateur peut envoyer des centaines d'événements par seconde).
     */
    backoffice(...views: BackofficeView[]) {
      for (const v of views) pendingViews.add(v);
      if (!timer) timer = setTimeout(flushBackoffice, delay);
    },
    close() {
      if (timer) clearTimeout(timer);
      timer = null;
      clients.clear();
    },
  };
}

export type LiveHub = ReturnType<typeof createLiveHub>;
