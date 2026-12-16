import { randomBytes } from 'node:crypto';
import type { DB } from '../db/database.js';
import { getProduct } from '../db/products.js';
import type { AlertService } from './alerts.js';
import type { LiveHub } from './live.js';
import { MIN_TOTAL_BELLS, CURRENCY, type PaymentProvider, type WebhookEvent } from './stripe.js';

/**
 * Paiement (PAYMENT.md, Stripe en mode test).
 * Règle centrale : une commande n'est confirmée qu'à la réception du webhook signé de Stripe, jamais par la page
 * de retour du navigateur. Le webhook confirme la commande, baisse le stock, vide le panier, prévient en direct
 * le villageois et le back-office, et prépare order_placed pour le service de recommandation.
 */
export type PaymentStatus = 'pending' | 'paid' | 'cancelled' | 'failed' | 'refunded' | 'refund_failed';

/** Les pages Stripe expirent sans paiement au bout de 31 min (Stripe exige au moins 30 min ; 1 min de marge). */
export const CHECKOUT_TTL_MINUTES = 31;

const ALL_FEATURES = ['popular', 'usual', 'buy_again', 'similar', 'picked_for_you', 'cold_start'];

interface PaymentLine {
  product_id: string;
  name: string;
  quantity: number;
  unit_bells: number;
}

interface PaymentRow {
  id: string;
  villager_id: string;
  session_id: string;
  status: PaymentStatus;
  lines: string;
  total_bells: number;
  stripe_session_id: string | null;
  payment_intent_id: string | null;
  order_id: string | null;
  failure: string | null;
  created_at: string;
  updated_at: string;
}

export class PaymentError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public extra: Record<string, unknown> = {},
  ) {
    super(message);
  }
}

export interface PaymentServiceOptions {
  provider: PaymentProvider | null;
  /** Adresse du site vue par le navigateur, pour les pages de retour (SITE_URL). */
  siteUrl: string;
  live?: LiveHub;
  /** Alertes du back-office : rupture et stock bas après une vente, paiement à rembourser ou sans webhook. */
  alerts?: AlertService;
  /** Panier vidé par une commande confirmée : les membres d'un panier partagé sont prévenus. */
  onCartChanged?: (villagerId: string) => void;
  /** Appelé après une commande confirmée : envoi immédiat de order_placed et des ruptures au service. */
  onOrderConfirmed?: () => void;
  now?: () => Date;
  log?: (message: string) => void;
}

/** Ce que le webhook a fait, gardé avec l'identifiant de l'événement Stripe. */
type Outcome =
  | { result: 'duplicate' }
  | { result: 'ignored'; reason: string }
  | { result: 'confirmed'; payment: PaymentRow; orderId: string; stock: { productId: string; stock: number }[] }
  | { result: 'refund'; payment: PaymentRow; reason: string }
  | { result: 'updated'; payment: PaymentRow };

export function createPaymentService(db: DB, opts: PaymentServiceOptions) {
  const now = opts.now ?? (() => new Date());
  const provider = opts.provider;
  const siteUrl = opts.siteUrl.replace(/\/+$/, '');

  const byId = db.prepare('SELECT * FROM payments WHERE id = ?');
  const setStatus = db.prepare('UPDATE payments SET status = ?, failure = ?, updated_at = ? WHERE id = ?');

  const view = (p: PaymentRow) => ({
    id: p.id,
    status: p.status,
    orderId: p.order_id,
    totalBells: p.total_bells,
    itemCount: (JSON.parse(p.lines) as PaymentLine[]).reduce((n, l) => n + l.quantity, 0),
    failure: p.failure,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  });

  function requireProvider() {
    if (!provider) {
      throw new PaymentError(
        503,
        'payment_not_configured',
        'Le paiement n’est pas configuré sur ce serveur (clés Stripe de test absentes du fichier .env).',
      );
    }
    return provider;
  }

  /** Ferme les pages de paiement encore ouvertes du villageois : un seul paiement en cours à la fois. */
  async function closeOtherCheckouts(villagerId: string, keep: string) {
    const open = db
      .prepare("SELECT * FROM payments WHERE villager_id = ? AND status = 'pending' AND id != ? AND stripe_session_id IS NOT NULL")
      .all(villagerId, keep) as PaymentRow[];
    for (const p of open) {
      try {
        await provider!.expireCheckout(p.stripe_session_id!);
        setStatus.run('cancelled', 'Remplacé par un nouveau passage à la caisse.', now().toISOString(), p.id);
      } catch {
        // Déjà payé ou déjà expiré : le webhook dira ce qu'il en est.
      }
    }
  }

  /** Passage à la caisse : vérifie le panier, prépare le paiement et rend l'adresse de la page Stripe. */
  async function start(villagerId: string, sessionId: unknown) {
    const stripe = requireProvider();
    // Panier partagé : seul son créateur paie (la commande est à son nom).
    const sharedOwner = db.prepare('SELECT owner_id FROM shared_cart_members WHERE villager_id = ?').get(villagerId) as { owner_id: string } | undefined;
    if (sharedOwner) {
      throw new PaymentError(403, 'shared_cart_member', `Ce panier partagé sera payé par ${sharedOwner.owner_id}, qui l’a créé.`);
    }
    const rows = db
      .prepare('SELECT product_id AS productId, quantity FROM cart_items WHERE account_id = ? ORDER BY added_at, product_id')
      .all(villagerId) as { productId: string; quantity: number }[];
    if (rows.length === 0) throw new PaymentError(400, 'empty_cart', 'Votre panier est vide.');

    const lines: PaymentLine[] = [];
    const missing: { productId: string; name: string; available: number }[] = [];
    for (const r of rows) {
      const product = getProduct(db, r.productId);
      if (!product) continue;
      if (product.stock < r.quantity) missing.push({ productId: product.id, name: product.name, available: Math.max(product.stock, 0) });
      lines.push({ product_id: product.id, name: product.name, quantity: r.quantity, unit_bells: product.priceBells });
    }
    if (missing.length > 0) {
      const names = missing.map((m) => (m.available === 0 ? `${m.name} (en rupture)` : `${m.name} (plus que ${m.available})`));
      throw new PaymentError(409, 'not_enough_stock', `Stock insuffisant : ${names.join(', ')}. Modifiez votre panier avant de payer.`, {
        products: missing,
      });
    }
    const total = lines.reduce((n, l) => n + l.quantity * l.unit_bells, 0);
    if (total < MIN_TOTAL_BELLS) {
      throw new PaymentError(400, 'amount_too_small', `Le paiement en ligne demande au moins ${MIN_TOTAL_BELLS} clochettes.`);
    }

    const id = `P-${randomBytes(6).toString('hex')}`;
    const at = now().toISOString();
    const tab = typeof sessionId === 'string' && sessionId.trim() ? sessionId.trim().slice(0, 100) : `paiement-${id}`;
    db.prepare(
      `INSERT INTO payments (id, villager_id, session_id, status, lines, total_bells, created_at, updated_at)
       VALUES (?, ?, ?, 'pending', ?, ?, ?, ?)`,
    ).run(id, villagerId, tab, JSON.stringify(lines), total, at, at);

    let checkout: { sessionId: string; url: string };
    try {
      checkout = await stripe.createCheckout({
        paymentId: id,
        lines: lines.map((l) => ({ name: l.name, unitBells: l.unit_bells, quantity: l.quantity })),
        successUrl: `${siteUrl}/paiement/${id}`,
        cancelUrl: `${siteUrl}/paiement/${id}?annule=1`,
        expiresAt: Math.floor(now().getTime() / 1000) + CHECKOUT_TTL_MINUTES * 60,
      });
    } catch (err) {
      opts.log?.(`Stripe indisponible pour ${id} : ${(err as Error).message}`);
      setStatus.run('failed', 'Stripe n’a pas répondu.', now().toISOString(), id);
      throw new PaymentError(
        503,
        'payment_unavailable',
        'Le paiement est momentanément indisponible. Votre panier est gardé : réessayez dans quelques minutes.',
      );
    }
    db.prepare('UPDATE payments SET stripe_session_id = ?, updated_at = ? WHERE id = ?').run(checkout.sessionId, now().toISOString(), id);
    void closeOtherCheckouts(villagerId, id);
    return { paymentId: id, url: checkout.url };
  }

  /** État d'un paiement, lu par la page de retour de Stripe : on note ce retour (sans webhook ensuite, une alerte est levée). */
  function get(villagerId: string, id: string) {
    const p = byId.get(id) as PaymentRow | undefined;
    if (!p || p.villager_id !== villagerId) throw new PaymentError(404, 'payment_not_found', 'Paiement introuvable.');
    if (p.status === 'pending' && p.stripe_session_id) {
      db.prepare('UPDATE payments SET returned_at = COALESCE(returned_at, ?) WHERE id = ?').run(now().toISOString(), id);
    }
    return view(p);
  }

  /** « Retour » depuis la page Stripe : la page est fermée chez Stripe pour qu'elle ne puisse plus être payée. */
  async function cancel(villagerId: string, id: string) {
    const p = byId.get(id) as PaymentRow | undefined;
    if (!p || p.villager_id !== villagerId) throw new PaymentError(404, 'payment_not_found', 'Paiement introuvable.');
    if (p.status !== 'pending') return view(p);
    if (p.stripe_session_id) {
      try {
        await requireProvider().expireCheckout(p.stripe_session_id);
      } catch {
        // Stripe refuse (paiement déjà fait, ou injoignable) : on ne conclut rien, le webhook tranchera.
        return view(p);
      }
    }
    setStatus.run('cancelled', 'Paiement annulé avant d’être payé.', now().toISOString(), id);
    const cancelled = byId.get(id) as PaymentRow;
    opts.alerts?.paymentChanged(cancelled);
    return view(cancelled);
  }

  const nextOrderId = () => {
    const { n } = db.prepare("SELECT MAX(CAST(SUBSTR(id, 3) AS INTEGER)) AS n FROM orders WHERE id LIKE 'O-%'").get() as { n: number | null };
    return `O-${String((n ?? 0) + 1).padStart(6, '0')}`;
  };

  /** Paiement reçu par Stripe : crée la commande, sauf si le stock ou le montant ne correspondent plus. Dans une transaction. */
  function confirm(payment: PaymentRow, session: Record<string, unknown>): Outcome {
    const intent = typeof session.payment_intent === 'string' ? session.payment_intent : null;
    if (intent) db.prepare('UPDATE payments SET payment_intent_id = ? WHERE id = ?').run(intent, payment.id);
    const current = byId.get(payment.id) as PaymentRow;

    if (current.status === 'paid') return { result: 'ignored', reason: 'commande déjà confirmée' };
    // Payé alors que le site l'avait annulé (expiration ratée) : on rembourse plutôt que de garder l'argent.
    if (current.status !== 'pending') return { result: 'refund', payment: current, reason: 'Paiement reçu après l’annulation.' };
    if (session.amount_total !== current.total_bells || String(session.currency).toLowerCase() !== CURRENCY) {
      return { result: 'refund', payment: current, reason: 'Montant payé différent du panier.' };
    }

    const lines = JSON.parse(current.lines) as PaymentLine[];
    const short = lines.flatMap((l) => {
      const product = getProduct(db, l.product_id);
      return !product || product.stock < l.quantity ? [l.name] : [];
    });
    if (short.length > 0) {
      return { result: 'refund', payment: current, reason: `Plus assez de stock au moment de confirmer : ${short.join(', ')}.` };
    }

    const at = now();
    const orderId = nextOrderId();
    const { n } = db.prepare('SELECT COUNT(*) AS n FROM orders WHERE villager_id = ?').get(current.villager_id) as { n: number };
    db.prepare("INSERT INTO orders (id, villager_id, order_number, ordered_at, source) VALUES (?, ?, ?, ?, 'site')").run(
      orderId,
      current.villager_id,
      n + 1,
      at.toISOString().slice(0, 10),
    );
    const insertLine = db.prepare('INSERT INTO order_lines (order_id, product_id, quantity) VALUES (?, ?, ?)');
    const decrement = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ?');
    // Le panier perd ce qui vient d'être acheté (il a pu changer pendant le paiement : le reste est gardé).
    const dropFromCart = db.prepare('DELETE FROM cart_items WHERE account_id = ? AND product_id = ? AND quantity <= ?');
    const takeFromCart = db.prepare('UPDATE cart_items SET quantity = quantity - ? WHERE account_id = ? AND product_id = ?');
    const stock: { productId: string; stock: number }[] = [];
    for (const l of lines) {
      insertLine.run(orderId, l.product_id, l.quantity);
      decrement.run(l.quantity, l.product_id);
      if (dropFromCart.run(current.villager_id, l.product_id, l.quantity).changes === 0) {
        takeFromCart.run(l.quantity, current.villager_id, l.product_id);
      }
      stock.push({ productId: l.product_id, stock: getProduct(db, l.product_id)!.stock });
    }

    // order_placed (CONTRACT.md §4) : pas de consentement requis, c'est l'exécution de la commande.
    const event = {
      type: 'order_placed',
      session_id: current.session_id,
      occurred_at: at.toISOString(),
      user_id: current.villager_id,
      order_id: orderId,
      lines: lines.map((l) => ({ product_id: l.product_id, quantity: l.quantity })),
      simulated: false,
    };
    db.prepare(
      `INSERT INTO events (received_at, occurred_at, type, session_id, user_id, product_id, payload, simulated)
       VALUES (?, ?, 'order_placed', ?, ?, NULL, ?, 0)`,
    ).run(at.toISOString(), at.toISOString(), current.session_id, current.villager_id, JSON.stringify(event));

    db.prepare("UPDATE payments SET status = 'paid', order_id = ?, failure = NULL, updated_at = ? WHERE id = ?").run(
      orderId,
      at.toISOString(),
      current.id,
    );
    return { result: 'confirmed', payment: byId.get(current.id) as PaymentRow, orderId, stock };
  }

  const paymentFor = (object: Record<string, unknown>) => {
    const metadata = (object.metadata ?? {}) as Record<string, unknown>;
    const id = (object.client_reference_id ?? metadata.payment_id) as string | undefined;
    return id ? ((byId.get(id) as PaymentRow | undefined) ?? null) : null;
  };

  /** Traitement d'un événement déjà vérifié, dans une transaction avec son enregistrement (jamais traité deux fois). */
  const processEvent = db.transaction((event: WebhookEvent): Outcome => {
    const fresh = db
      .prepare("INSERT OR IGNORE INTO stripe_events (id, type, received_at, result) VALUES (?, ?, ?, 'pending')")
      .run(event.id, event.type, now().toISOString()).changes;
    if (fresh === 0) return { result: 'duplicate' };

    const object = event.data?.object ?? {};
    let outcome: Outcome;
    const payment = event.type.startsWith('checkout.session.') ? paymentFor(object) : null;
    const at = now().toISOString();

    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        if (!payment) outcome = { result: 'ignored', reason: 'paiement inconnu du site' };
        // Moyen de paiement différé : on attend async_payment_succeeded (une carte est payée tout de suite).
        else if (object.payment_status !== 'paid') outcome = { result: 'ignored', reason: 'paiement pas encore reçu' };
        else outcome = confirm(payment, object);
        break;
      case 'checkout.session.expired':
        if (!payment) outcome = { result: 'ignored', reason: 'paiement inconnu du site' };
        else if (payment.status !== 'pending') outcome = { result: 'ignored', reason: `déjà ${payment.status}` };
        else {
          setStatus.run('cancelled', 'Page de paiement expirée sans paiement.', at, payment.id);
          outcome = { result: 'updated', payment: byId.get(payment.id) as PaymentRow };
        }
        break;
      case 'checkout.session.async_payment_failed':
        if (!payment || payment.status !== 'pending') outcome = { result: 'ignored', reason: 'rien à changer' };
        else {
          setStatus.run('failed', 'Le paiement a échoué.', at, payment.id);
          outcome = { result: 'updated', payment: byId.get(payment.id) as PaymentRow };
        }
        break;
      case 'payment_intent.payment_failed': {
        // Carte refusée : la page Stripe reste ouverte et le villageois peut réessayer. On garde seulement la raison.
        const metadata = (object.metadata ?? {}) as Record<string, unknown>;
        const p = typeof metadata.payment_id === 'string' ? (byId.get(metadata.payment_id) as PaymentRow | undefined) : undefined;
        const error = (object.last_payment_error ?? {}) as { message?: string };
        if (!p || p.status !== 'pending') outcome = { result: 'ignored', reason: 'rien à changer' };
        else {
          setStatus.run('pending', `Carte refusée : ${error.message ?? 'raison inconnue'}`, at, p.id);
          outcome = { result: 'updated', payment: byId.get(p.id) as PaymentRow };
        }
        break;
      }
      default:
        outcome = { result: 'ignored', reason: 'événement non utilisé' };
    }

    if (outcome.result === 'refund') {
      setStatus.run('refund_failed', outcome.reason, at, outcome.payment.id); // devient « refunded » une fois Stripe d'accord
    }
    const summary = outcome.result === 'ignored' ? `ignoré : ${outcome.reason}` : outcome.result === 'duplicate' ? 'doublon' : outcome.result;
    db.prepare('UPDATE stripe_events SET result = ? WHERE id = ?').run(summary, event.id);
    return outcome;
  });

  function notify(p: PaymentRow) {
    opts.live?.payment(p.villager_id, { payment_id: p.id, status: p.status, order_id: p.order_id });
    opts.alerts?.paymentChanged(p);
  }

  /** Webhook Stripe : vérifie la signature, traite l'événement une seule fois, puis prévient en direct. */
  async function handleWebhook(rawBody: Buffer | string, signature: string | undefined) {
    const event = requireProvider().verify(rawBody, signature); // SignatureError si absente ou fausse
    const outcome = processEvent(event);

    if (outcome.result === 'confirmed') {
      const { payment, orderId, stock } = outcome;
      for (const s of stock) opts.live?.stock(s.productId, s.stock);
      opts.alerts?.checkStock(
        stock.map((s) => s.productId),
        ` (commande ${orderId})`,
      );
      opts.live?.orderConfirmed(payment.villager_id, orderId);
      notify(payment);
      opts.live?.stale(payment.villager_id, ALL_FEATURES);
      opts.live?.backoffice('sales', 'flow', 'villagers');
      opts.onCartChanged?.(payment.villager_id);
      opts.onOrderConfirmed?.();
    } else if (outcome.result === 'refund') {
      const p = outcome.payment;
      const intent = (byId.get(p.id) as PaymentRow).payment_intent_id;
      try {
        if (!intent) throw new Error('paiement Stripe inconnu');
        await provider!.refund(intent, `refund-${p.id}`);
        setStatus.run('refunded', outcome.reason, now().toISOString(), p.id);
      } catch (err) {
        opts.log?.(`Remboursement de ${p.id} impossible : ${(err as Error).message}`);
      }
      notify(byId.get(p.id) as PaymentRow);
      opts.live?.backoffice('sales');
    } else if (outcome.result === 'updated') {
      notify(outcome.payment);
      opts.live?.backoffice('sales');
    }
    return { received: true, duplicate: outcome.result === 'duplicate', result: outcome.result };
  }

  return { enabled: provider !== null, start, get, cancel, handleWebhook };
}

export type PaymentService = ReturnType<typeof createPaymentService>;
