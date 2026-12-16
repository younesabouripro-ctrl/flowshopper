// Faux Stripe pour les tests automatiques (e2e) — pas Stripe, et jamais utilisé pour la démonstration.
//
// La CI n'a ni clé Stripe ni accès à Internet : ce serveur local répond aux trois appels que le site fait à Stripe
// (créer une page de paiement, la fermer, rembourser), affiche une page de paiement simplifiée, et envoie au site
// des webhooks signés exactement comme Stripe (en-tête Stripe-Signature, HMAC-SHA256 avec la clé whsec_…).
// Le site les vérifie avec le SDK officiel de Stripe : la vérification testée est la vraie.
//
// Le site s'y branche avec STRIPE_API_BASE=http://localhost:12111 (PAYMENT.md §7).
// Aucune dépendance : `node mocks/stripe-test/server.mjs`.

import { createHmac, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const escape = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const euros = (cents) => (cents / 100).toLocaleString('fr-FR', { style: 'currency', currency: 'EUR' });

/** En-tête Stripe-Signature : t=horodatage,v1=HMAC-SHA256(secret, "t.corps"), comme Stripe. */
export function sign(payload, secret, timestamp = Math.floor(Date.now() / 1000)) {
  const v1 = createHmac('sha256', secret).update(`${timestamp}.${payload}`).digest('hex');
  return `t=${timestamp},v1=${v1}`;
}

/** Corps form-urlencoded du SDK (line_items[0][price_data][unit_amount]=…) → objet imbriqué. */
export function parseForm(body) {
  const out = {};
  for (const [key, value] of new URLSearchParams(body)) {
    const parts = key.split(/\[|\]\[|\]/).filter(Boolean);
    let node = out;
    parts.forEach((part, i) => {
      if (i === parts.length - 1) node[part] = value;
      else node = node[part] ??= {};
    });
  }
  return out;
}

export function createFakeStripe({ webhookUrl, webhookSecret, webhookDelayMs = 0, publicUrl, log = () => {} }) {
  const sessions = new Map();

  async function sendEvent(type, object) {
    // Identifiant unique, comme chez Stripe : jamais le même d'un démarrage à l'autre.
    const event = { id: `evt_fake_${randomBytes(8).toString('hex')}`, object: 'event', type, created: Math.floor(Date.now() / 1000), data: { object } };
    const payload = JSON.stringify(event);
    try {
      const res = await fetch(webhookUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Stripe-Signature': sign(payload, webhookSecret) },
        body: payload,
      });
      log(`webhook ${type} → ${res.status}`);
    } catch (err) {
      log(`webhook ${type} non reçu : ${err.message}`);
    }
  }
  const later = (fn) => (webhookDelayMs > 0 ? setTimeout(fn, webhookDelayMs) : fn());

  function payPage(s, message = '') {
    const lines = s.lines
      .map((l) => `<tr><td>${escape(l.name)}</td><td>${l.quantity}</td><td>${euros(l.unit_amount * l.quantity)}</td></tr>`)
      .join('');
    return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Paiement simulé (tests)</title>
<style>body{font:17px/1.5 system-ui,sans-serif;max-width:34rem;margin:2rem auto;padding:0 1rem;color:#1d2a3a}
table{width:100%;border-collapse:collapse;margin:1rem 0}td{padding:.3rem 0;border-bottom:1px solid #ccd}
button{font:inherit;padding:.7rem 1.2rem;margin:.3rem .3rem .3rem 0;border-radius:6px;border:2px solid #1d2a3a;background:#fff;cursor:pointer}
button.pay{background:#1d2a3a;color:#fff}.note{background:#fff4d6;padding:.6rem;border-radius:6px}[role=alert]{color:#a00000;font-weight:600}</style></head>
<body><main><p class="note">Page de paiement <strong>simulée</strong> pour les tests automatiques : ce n'est pas Stripe.</p>
<h1>Payer ${euros(s.amount_total)}</h1>
${message ? `<p role="alert">${escape(message)}</p>` : ''}
<table><caption>Commande</caption>${lines}</table>
<form method="post" action="/c/pay/${s.id}"><button class="pay" name="action" value="pay">Payer avec la carte de test 4242</button>
<button name="action" value="decline">Essayer une carte refusée</button></form>
<p><a href="${escape(s.cancel_url)}">Retour au site</a></p></main></body></html>`;
  }

  const json = (res, status, body) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Request-Id': `req_fake_${randomBytes(4).toString('hex')}` });
    res.end(JSON.stringify(body));
  };
  const stripeError = (res, status, message) => json(res, status, { error: { type: 'invalid_request_error', message } });

  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    let body = '';
    for await (const chunk of req) body += chunk;
    const form = parseForm(body);

    if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { status: 'ok' });

    // API Stripe utilisée par le site
    if (req.method === 'POST' && url.pathname === '/v1/checkout/sessions') {
      const lines = Object.values(form.line_items ?? {}).map((l) => ({
        name: l.price_data.product_data.name,
        unit_amount: Number(l.price_data.unit_amount),
        quantity: Number(l.quantity),
      }));
      const id = `cs_test_fake_${randomBytes(6).toString('hex')}`;
      const s = {
        id,
        object: 'checkout.session',
        mode: 'payment',
        status: 'open',
        payment_status: 'unpaid',
        client_reference_id: form.client_reference_id ?? null,
        metadata: form.metadata ?? {},
        intent_metadata: form.payment_intent_data?.metadata ?? {},
        currency: form.line_items?.[0]?.price_data?.currency ?? 'eur',
        amount_total: lines.reduce((n, l) => n + l.unit_amount * l.quantity, 0),
        success_url: form.success_url,
        cancel_url: form.cancel_url,
        expires_at: Number(form.expires_at),
        payment_intent: null,
        lines,
        url: `${publicUrl}/c/pay/${id}`,
      };
      sessions.set(id, s);
      const { lines: _lines, intent_metadata: _meta, ...pub } = s;
      return json(res, 200, pub);
    }
    const expire = url.pathname.match(/^\/v1\/checkout\/sessions\/([^/]+)\/expire$/);
    if (req.method === 'POST' && expire) {
      const s = sessions.get(expire[1]);
      if (!s) return stripeError(res, 404, 'No such checkout.session');
      if (s.status !== 'open') return stripeError(res, 400, `Only Checkout Sessions with a status of open can be expired (status: ${s.status}).`);
      s.status = 'expired';
      later(() => sendEvent('checkout.session.expired', { ...s, lines: undefined, intent_metadata: undefined }));
      return json(res, 200, { ...s, lines: undefined, intent_metadata: undefined });
    }
    if (req.method === 'POST' && url.pathname === '/v1/refunds') {
      return json(res, 200, { id: `re_fake_${randomBytes(4).toString('hex')}`, object: 'refund', status: 'succeeded', payment_intent: form.payment_intent });
    }

    // Page de paiement simulée
    const pay = url.pathname.match(/^\/c\/pay\/([^/]+)$/);
    if (pay) {
      const s = sessions.get(pay[1]);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      if (!s || s.status !== 'open') {
        res.writeHead(410);
        return res.end('<!doctype html><html lang="fr"><title>Page fermée</title><h1>Cette page de paiement est fermée.</h1></html>');
      }
      if (req.method === 'GET') return res.end(payPage(s));
      if (form.action === 'decline') {
        void sendEvent('payment_intent.payment_failed', {
          id: `pi_fake_${s.id}`,
          object: 'payment_intent',
          metadata: s.intent_metadata,
          last_payment_error: { code: 'card_declined', message: 'Votre carte a été refusée.' },
        });
        return res.end(payPage(s, 'Votre carte a été refusée. Essayez une autre carte.'));
      }
      s.status = 'complete';
      s.payment_status = 'paid';
      s.payment_intent = `pi_fake_${s.id}`;
      const { lines: _lines, intent_metadata: _meta, ...object } = s;
      later(() => sendEvent('checkout.session.completed', object));
      res.writeHead(303, { Location: s.success_url });
      return res.end();
    }

    stripeError(res, 404, `Route inconnue du faux Stripe : ${req.method} ${url.pathname}`);
  });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.env.FAKE_STRIPE_PORT ?? 12111);
  const server = createFakeStripe({
    webhookUrl: process.env.FAKE_STRIPE_WEBHOOK_URL ?? 'http://localhost:3001/api/webhooks/stripe',
    webhookSecret: process.env.FAKE_STRIPE_WEBHOOK_SECRET ?? 'whsec_faux_stripe',
    webhookDelayMs: Number(process.env.FAKE_STRIPE_WEBHOOK_DELAY_MS ?? 0),
    publicUrl: `http://localhost:${port}`,
    log: (m) => console.log(`[faux Stripe] ${m}`),
  });
  server.listen(port, () => console.log(`Faux Stripe (tests) sur http://localhost:${port}`));
}
