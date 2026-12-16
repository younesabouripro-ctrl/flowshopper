import { createContext, type ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { addManyToCart, addToCart, clearCart, fetchCart, replaceInCart, setCartQuantity } from './api';
import { useAuth } from './auth';
import { useLive } from './live';
import { shortName } from './format';
import { isOfflineError, OUTBOX_PREFIX } from './offline';
import { track } from './tracking';
import type { Cart, Product } from './types';

export type CartSource = 'catalog' | 'product_page' | 'cart' | 'recommendation' | 'usual_basket';

interface CartState {
  /** null tant que le panier n'est pas chargé, ou si personne n'est connecté. */
  cart: Cart | null;
  /** Dernière annonce pour le lecteur d'écran (« Baguette ajoutée au panier »). */
  announcement: string;
  /** `product` : permet d'afficher la ligne même hors ligne (le serveur n'est pas joignable pour la décrire). */
  add(productId: string, quantity: number, source: CartSource, product?: Product): Promise<void>;
  /** Ajoute plusieurs produits ; rend le nombre d'ajoutés et les noms des produits sautés. */
  addMany(items: { productId: string; name: string }[], source: CartSource): Promise<{ added: number; skipped: string[] }>;
  setQuantity(productId: string, quantity: number): Promise<void>;
  remove(productId: string): Promise<void>;
  clear(): Promise<void>;
  /** Remplace une ligne par un autre produit, à la même quantité (aide au budget). */
  replace(fromId: string, toId: string, source: CartSource): Promise<void>;
  /** Relit le panier (panier partagé rejoint ou quitté). */
  reload(): Promise<void>;
  /** Changements faits hors ligne, pas encore envoyés au serveur. */
  pendingCount: number;
}

/** Hors ligne : quantité voulue pour chaque produit changé, envoyée au retour de la connexion (gardée dans le navigateur). */
type Outbox = Record<string, { quantity: number; product?: Product }>;

function readOutbox(accountId: string): Outbox {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_PREFIX + accountId) ?? '{}') as Outbox;
  } catch {
    return {};
  }
}
function writeOutbox(accountId: string, outbox: Outbox) {
  try {
    if (Object.keys(outbox).length === 0) localStorage.removeItem(OUTBOX_PREFIX + accountId);
    else localStorage.setItem(OUTBOX_PREFIX + accountId, JSON.stringify(outbox));
  } catch {
    // stockage plein ou interdit : le changement reste seulement à l'écran
  }
}

/** Le panier tel qu'il sera une fois les changements en attente envoyés. */
function withPending(cart: Cart, outbox: Outbox): Cart {
  let lines = [...cart.lines];
  for (const [id, { quantity, product }] of Object.entries(outbox)) {
    const i = lines.findIndex((l) => l.product.id === id);
    const p = i >= 0 ? lines[i].product : product;
    if (quantity === 0) lines = lines.filter((l) => l.product.id !== id);
    else if (i >= 0) lines[i] = { ...lines[i], quantity, lineTotalBells: lines[i].product.priceBells * quantity };
    else if (p) lines.push({ product: p, quantity, lineTotalBells: p.priceBells * quantity, addedBy: null });
  }
  return { ...cart, lines, itemCount: lines.reduce((n, l) => n + l.quantity, 0), totalBells: lines.reduce((n, l) => n + l.lineTotalBells, 0) };
}

const CartContext = createContext<CartState | null>(null);

const nameOf = (cart: Cart | null, productId: string) => {
  const line = cart?.lines.find((l) => l.product.id === productId);
  return line ? shortName(line.product.name, line.product.brand) : 'Le produit';
};

const articles = (n: number) => `${n} article${n > 1 ? 's' : ''} dans le panier`;

/** Panier du villageois connecté, partagé par l'en-tête, les cartes produit et la page /panier. */
export function CartProvider({ children }: { children: ReactNode }) {
  const { account } = useAuth();
  const [cart, setCart] = useState<Cart | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const [outbox, setOutbox] = useState<Outbox>({});
  const syncing = useRef(false);
  const villagerId = account?.role === 'villager' ? account.id : null;

  const saveOutbox = useCallback(
    (next: Outbox) => {
      setOutbox(next);
      if (villagerId) writeOutbox(villagerId, next);
    },
    [villagerId],
  );

  /** Retour de la connexion : les changements faits hors ligne partent, dans l'ordre, puis le panier est relu. */
  const sync = useCallback(async () => {
    if (!villagerId || syncing.current) return;
    const pending = readOutbox(villagerId);
    const entries = Object.entries(pending);
    if (entries.length === 0) return;
    syncing.current = true;
    const problems: string[] = [];
    try {
      for (const [id, { quantity, product }] of entries) {
        try {
          await setCartQuantity(id, quantity);
        } catch (err) {
          if (isOfflineError(err)) return; // toujours hors ligne : tout reste en attente
          problems.push(`${product ? shortName(product.name, product.brand) : id} : ${(err as Error).message}`);
        }
      }
      saveOutbox({});
      const next = await fetchCart();
      setCart(next);
      const n = entries.length;
      setAnnouncement(
        `Connexion revenue : ${n} changement${n > 1 ? 's' : ''} du panier envoyé${n > 1 ? 's' : ''}. ${problems.length ? `Pas pris en compte : ${problems.join(' ; ')}.` : articles(next.itemCount) + '.'}`,
      );
    } catch {
      // panier injoignable : on réessaiera au prochain retour de la connexion
    } finally {
      syncing.current = false;
    }
  }, [villagerId, saveOutbox]);

  useEffect(() => {
    if (!villagerId) {
      setCart(null);
      setOutbox({});
      return;
    }
    const pending = readOutbox(villagerId);
    setOutbox(pending);
    const ctrl = new AbortController();
    fetchCart(ctrl.signal)
      .then((c) => {
        // Hors ligne (panier lu dans le cache), ou en attente d'envoi : on montre le panier avec les changements faits.
        setCart(withPending(c, pending));
        if (navigator.onLine && Object.keys(pending).length) void sync();
      })
      .catch(() => undefined); // panier indisponible : la boutique reste utilisable
    return () => ctrl.abort();
  }, [villagerId, sync]);

  useEffect(() => {
    const onOnline = () => void sync();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [sync]);

  /** Change le panier à l'écran et met le changement en attente d'envoi. */
  function offlineChange(productId: string, quantity: number, product?: Product) {
    const known = product ?? cart?.lines.find((l) => l.product.id === productId)?.product ?? outbox[productId]?.product;
    const next = { ...outbox, [productId]: { quantity, product: known } };
    saveOutbox(next);
    const updated = cart ? withPending(cart, { [productId]: { quantity, product: known } }) : cart;
    setCart(updated);
    return updated;
  }
  const later = 'hors ligne, ce sera envoyé au retour de la connexion';
  const needsNetwork = (what: string) => new Error(`Vous êtes hors ligne : ${what} demande une connexion.`);

  // Temps réel : un produit du panier change de stock (paiement d'un autre villageois), ou la connexion revient.
  const reload = () => {
    if (account?.role === 'villager') fetchCart().then(setCart).catch(() => undefined);
  };
  useLive('stock:updated', (d) => {
    if (cart?.lines.some((l) => l.product.id === d.product_id)) reload();
  });
  useLive('resync', () => {
    if (Object.keys(outbox).length) void sync();
    else reload();
  });
  useLive('order:confirmed', reload);
  // Panier partagé : un autre membre l'a modifié (ou payé, ou le partage s'arrête) ; ses propres changements sont déjà annoncés.
  useLive('cart:updated', (d) => {
    if (account?.role !== 'villager') return;
    fetchCart()
      .then((next) => {
        setCart(next);
        if (d.by === account.id) return;
        if (d.change === 'items') setAnnouncement(`${String(d.by)} a modifié le panier partagé. ${articles(next.itemCount)}.`);
        if (d.change === 'paid') setAnnouncement(`${String(d.by)} a payé le panier partagé.`);
        if (d.change === 'closed') setAnnouncement(`${String(d.by)} a arrêté le partage : vous retrouvez votre panier. ${articles(next.itemCount)}.`);
      })
      .catch(() => undefined);
  });

  const quantityOf = useCallback(
    (productId: string) => cart?.lines.find((l) => l.product.id === productId)?.quantity ?? 0,
    [cart],
  );

  const value: CartState = {
    cart,
    announcement,
    pendingCount: Object.keys(outbox).length,
    async add(productId, quantity, source, product) {
      let next: Cart | null;
      try {
        next = await addToCart(productId, quantity);
        setCart(next);
      } catch (err) {
        if (!isOfflineError(err)) throw err;
        const target = Math.min(quantityOf(productId) + quantity, product?.stock ?? 99, 99);
        next = offlineChange(productId, target, product);
        track('cart_item_added', { product_id: productId, quantity, source });
        setAnnouncement(`${product ? shortName(product.name, product.brand) : nameOf(next, productId)} ajouté au panier, ${later}. ${articles(next?.itemCount ?? 0)}.`);
        return;
      }
      track('cart_item_added', { product_id: productId, quantity, source });
      setAnnouncement(`${nameOf(next, productId)} ajouté au panier. ${articles(next.itemCount)}.`);
    },
    async addMany(items, source) {
      if (!navigator.onLine) throw needsNetwork('« Tout ajouter »');
      const res = await addManyToCart(items.map((i) => ({ productId: i.productId, quantity: 1 })));
      setCart(res.cart);
      for (const a of res.added) track('cart_item_added', { product_id: a.productId, quantity: a.quantity, source });
      const skipped = res.skipped.map((s) => items.find((i) => i.productId === s.productId)?.name ?? s.productId);
      const n = res.added.length;
      setAnnouncement(`${n} produit${n > 1 ? 's' : ''} ajouté${n > 1 ? 's' : ''} au panier. ${articles(res.cart.itemCount)}.`);
      return { added: n, skipped };
    },
    async setQuantity(productId, quantity) {
      const before = quantityOf(productId);
      const name = nameOf(cart, productId);
      let next: Cart | null;
      let offline = false;
      try {
        next = await setCartQuantity(productId, quantity);
        setCart(next);
      } catch (err) {
        if (!isOfflineError(err)) throw err;
        next = offlineChange(productId, quantity);
        offline = true;
      }
      const count = `${articles(next?.itemCount ?? 0)}.`;
      if (quantity > before) track('cart_item_added', { product_id: productId, quantity: quantity - before, source: 'cart' });
      if (quantity < before) track('cart_item_removed', { product_id: productId, quantity: before - quantity });
      const done = quantity === 0 ? `${name} retiré du panier` : `${name} : quantité ${quantity}`;
      setAnnouncement(offline ? `${done}, ${later}. ${count}` : `${done}. ${count}`);
    },
    async remove(productId) {
      await value.setQuantity(productId, 0);
    },
    async reload() {
      if (account?.role === 'villager') setCart(await fetchCart());
    },
    async replace(fromId, toId, source) {
      if (!navigator.onLine) throw needsNetwork('le remplacement');
      const from = nameOf(cart, fromId);
      const { cart: next, quantity } = await replaceInCart(fromId, toId);
      setCart(next);
      track('cart_item_removed', { product_id: fromId, quantity });
      track('cart_item_added', { product_id: toId, quantity, source });
      setAnnouncement(`${from} remplacé par ${nameOf(next, toId)}. ${articles(next.itemCount)}.`);
    },
    async clear() {
      const lines = cart?.lines ?? [];
      try {
        setCart(await clearCart());
      } catch (err) {
        if (!isOfflineError(err)) throw err;
        const next = { ...outbox };
        for (const l of lines) next[l.product.id] = { quantity: 0, product: l.product };
        saveOutbox(next);
        setCart(cart ? withPending(cart, next) : cart);
        for (const l of lines) track('cart_item_removed', { product_id: l.product.id, quantity: l.quantity });
        setAnnouncement(`Panier vidé, ${later}.`);
        return;
      }
      for (const l of lines) track('cart_item_removed', { product_id: l.product.id, quantity: l.quantity });
      setAnnouncement('Panier vidé.');
    },
  };

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}

export function useCart(): CartState {
  const ctx = useContext(CartContext);
  if (!ctx) throw new Error('useCart doit être utilisé dans <CartProvider>');
  return ctx;
}
