import Stripe from 'stripe';

/**
 * Prestataire de paiement vu par le site : seulement ce dont il a besoin. En production, Stripe en mode test ;
 * dans les tests unitaires, un faux ; en e2e, Stripe pointé sur un faux serveur local (STRIPE_API_BASE).
 */
export interface CheckoutLine {
  name: string;
  /** Prix unitaire en clochettes. Stripe reçoit des centimes d'euro : 1 clochette = 1 centime (mode test). */
  unitBells: number;
  quantity: number;
}

export interface WebhookEvent {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

export interface PaymentProvider {
  createCheckout(input: {
    paymentId: string;
    lines: CheckoutLine[];
    successUrl: string;
    cancelUrl: string;
    /** Secondes depuis 1970 ; Stripe demande au moins 30 min. */
    expiresAt: number;
  }): Promise<{ sessionId: string; url: string }>;
  /** Ferme la page de paiement : elle ne peut plus être payée. */
  expireCheckout(sessionId: string): Promise<void>;
  /** Rembourse un paiement (une seule fois, même appelé deux fois : clé d'idempotence). */
  refund(paymentIntentId: string, idempotencyKey: string): Promise<void>;
  /** Vérifie la signature Stripe-Signature sur le corps brut ; lève une erreur si elle est absente ou fausse. */
  verify(rawBody: Buffer | string, signature: string | undefined): WebhookEvent;
}

export const CURRENCY = 'eur';
/** Stripe refuse un paiement de moins de 0,50 € : 50 clochettes. */
export const MIN_TOTAL_BELLS = 50;

export class SignatureError extends Error {}

/** Une clé de production n'est jamais acceptée : le sujet n'autorise que le mode test. */
export function isLiveKey(key: string) {
  return /^(sk|rk)_live_/.test(key) || /^pk_live_/.test(key);
}

export function createStripeProvider(opts: { secretKey: string; webhookSecret: string; apiBase?: string }): PaymentProvider {
  // STRIPE_API_BASE : uniquement pour les tests e2e (faux Stripe local, la CI n'a ni clé ni accès à Stripe).
  const base = opts.apiBase ? new URL(opts.apiBase) : null;
  const stripe = new Stripe(opts.secretKey, {
    maxNetworkRetries: 1,
    timeout: 10_000,
    ...(base ? { host: base.hostname, port: Number(base.port || 80), protocol: base.protocol.replace(':', '') as 'http' | 'https' } : {}),
  });

  return {
    async createCheckout({ paymentId, lines, successUrl, cancelUrl, expiresAt }) {
      const session = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          client_reference_id: paymentId,
          // Seulement l'identifiant aléatoire du paiement : Stripe n'a pas besoin de savoir qui est le villageois.
          metadata: { payment_id: paymentId },
          // Pour relier un refus de carte (payment_intent.payment_failed) au paiement du site.
          payment_intent_data: { metadata: { payment_id: paymentId } },
          line_items: lines.map((l) => ({
            quantity: l.quantity,
            price_data: { currency: CURRENCY, unit_amount: l.unitBells, product_data: { name: l.name } },
          })),
          success_url: successUrl,
          cancel_url: cancelUrl,
          expires_at: expiresAt,
          locale: 'fr',
        },
        // Un double clic ou une nouvelle tentative réseau ne crée pas deux pages de paiement.
        { idempotencyKey: `checkout-${paymentId}` },
      );
      if (!session.url) throw new Error('Stripe n’a pas renvoyé d’adresse de paiement');
      return { sessionId: session.id, url: session.url };
    },
    async expireCheckout(sessionId) {
      await stripe.checkout.sessions.expire(sessionId);
    },
    async refund(paymentIntentId, idempotencyKey) {
      await stripe.refunds.create({ payment_intent: paymentIntentId }, { idempotencyKey });
    },
    verify(rawBody, signature) {
      if (!signature) throw new SignatureError('en-tête Stripe-Signature absent');
      try {
        return stripe.webhooks.constructEvent(rawBody, signature, opts.webhookSecret) as unknown as WebhookEvent;
      } catch (err) {
        throw new SignatureError((err as Error).message);
      }
    },
  };
}
