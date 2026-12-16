# Paiement (équipe Web)

Paiement par **Stripe en mode test** (décision D-32). Code : `server/src/services/payments.ts` (règles), `server/src/services/stripe.ts` (appels à Stripe), `server/src/routes/payments.ts` (routes), `web/src/shop/PaymentPage.tsx` (page de retour). Tests : `server/test/payments.test.ts`, `web/test/payment.test.tsx`, `e2e/payment.spec.ts`.

**Règle centrale** : une commande n'est confirmée **qu'à la réception du webhook signé de Stripe**. Le retour du navigateur sur le site ne confirme jamais rien : il affiche « Paiement en cours de vérification » et attend.

## 1. Provider and test mode

- **Prestataire** : Stripe, seulement en **mode test**, seul service externe autorisé par le sujet. Une clé de production (`sk_live_…`, `rk_live_…`) est refusée au démarrage : le paiement reste désactivé et le serveur l'explique.
- **Compte** : un compte Stripe gratuit ([dashboard.stripe.com/register](https://dashboard.stripe.com/register)), sans activer les paiements réels. Aucune carte bancaire n'est demandée.
- **Clés** : elles vont dans `.env`, jamais dans git. `.env.example` ne contient que des valeurs d'exemple.

  | Variable | Où la trouver |
  | --- | --- |
  | `STRIPE_SECRET_KEY` | Tableau de bord Stripe, mode test, « Clés API » : `sk_test_…` |
  | `STRIPE_WEBHOOK_SECRET` | Affichée par `stripe listen` (§7) : `whsec_…` |
  | `SITE_URL` | Adresse du site dans le navigateur (`http://localhost:5173`), pour revenir de la page Stripe |

  Sans ces clés, le site fonctionne, mais « Payer » répond « Le paiement n'est pas configuré sur ce serveur ».
- **Monnaie** : le site compte en clochettes, Stripe en euros. En mode test, **1 clochette = 1 centime d'euro** : un panier de 1 586 clochettes est payé 15,86 €. Stripe refuse les paiements de moins de 0,50 €, donc le site demande au moins 50 clochettes. Le panier l'indique sous le bouton.
- **Cartes de test** (date d'expiration future, code au choix) :

  | Carte | Résultat |
  | --- | --- |
  | `4242 4242 4242 4242` | Acceptée |
  | `4000 0000 0000 0002` | Refusée (`card_declined`) |
  | `4000 0025 0000 3155` | Demande une authentification 3-D Secure, puis acceptée |

## 2. Payment flow

Page de paiement **hébergée par Stripe** (Checkout) : aucun numéro de carte ne passe par notre serveur ni par notre site.

```mermaid
sequenceDiagram
  participant N as Navigateur du villageois
  participant O as Autre onglet (Mes commandes)
  participant A as API du site
  participant S as Stripe (test)
  participant R as Service de recommandation
  N->>A: POST /api/checkout { session_id }
  Note over A: vérifie stock et montant,<br/>enregistre le paiement « pending » (P-…)
  A->>S: créer la page de paiement (lignes, montant, P-…, expire dans 31 min)
  S-->>A: adresse de la page
  A-->>N: { paymentId, url }
  N->>S: le villageois saisit la carte de test
  S-->>N: retour sur /paiement/P-… : « Paiement en cours de vérification »
  S->>A: webhook checkout.session.completed (signé)
  Note over A: 1. signature vérifiée sur le corps brut<br/>2. événement enregistré (jamais traité deux fois)<br/>3. stock et montant revérifiés<br/>4. commande O-… créée, stock baissé, panier vidé,<br/>order_placed mis en file — tout dans une transaction
  A-->>S: 200
  A--)N: WebSocket payment:updated + order:confirmed
  Note over N: « Commande confirmée », sans recharger
  A--)O: WebSocket order:confirmed : la commande apparaît
  A--)N: stock:updated (tous les navigateurs), recommendations:stale
  A--)A: back-office « Ventes et stock » mis à jour en direct
  A->>R: POST /events (order_placed), PUT /stock/{id} si un produit tombe à 0
```

**Quand exactement la commande est confirmée** : dans la transaction qui traite le webhook `checkout.session.completed` (ou `checkout.session.async_payment_succeeded`), **après** la vérification de la signature, et seulement si Stripe indique `payment_status: "paid"`. Avant cela, le paiement existe (table `payments`), mais pas la commande (table `orders`). Le numéro de commande (`O-024836`…) est attribué à ce moment-là.

Ce qui est vérifié au passage à la caisse (`POST /api/checkout`, réservé aux villageois connectés) : panier non vide, stock suffisant pour chaque ligne (sinon 409 en nommant les produits), total d'au moins 50 clochettes. Si le villageois repasse à la caisse alors qu'une page Stripe est encore ouverte, l'ancienne est fermée chez Stripe : un seul paiement en cours à la fois.

## 3. Webhooks handled

| Événement Stripe | Effet sur le paiement et la commande | Effet sur le stock | Mise à jour en direct (CONTRACT.md §7) |
| --- | --- | --- | --- |
| `checkout.session.completed` avec `payment_status: "paid"` | Paiement `paid`, commande créée (`orders`, `source = 'site'`), panier vidé de ce qui a été acheté, `order_placed` mis en file pour le service | Baisse de la quantité achetée ; un produit tombé à 0 est signalé au service (`PUT /stock/{id}`) | `payment:updated` et `order:confirmed` au villageois (tous ses onglets), `stock:updated` à tous, `recommendations:stale` au villageois, `backoffice:updated` (ventes, flux, villageois) |
| `checkout.session.completed` avec `payment_status: "unpaid"` | Rien : moyen de paiement différé, on attend la suite (une carte est payée tout de suite) | Rien | Rien |
| `checkout.session.async_payment_succeeded` | Comme `completed` payé | Comme `completed` payé | Comme `completed` payé |
| `checkout.session.async_payment_failed` | Paiement `failed`, pas de commande | Rien | `payment:updated`, `backoffice:updated` (ventes) |
| `checkout.session.expired` | Paiement `cancelled` (page abandonnée ou fermée), pas de commande | Rien | `payment:updated`, `backoffice:updated` (ventes) |
| `payment_intent.payment_failed` | La raison (« Carte refusée : … ») est gardée ; le paiement reste `pending`, car le villageois peut réessayer une autre carte sur la page Stripe | Rien | `payment:updated`, `backoffice:updated` (ventes) |
| Tout autre événement | Accepté (200) et ignoré | Rien | Rien |

Si le paiement est reçu mais qu'il ne peut pas devenir une commande (stock épuisé entre-temps, montant différent du panier, paiement annulé par le site avant), il est **remboursé** (`refunds.create` avec une clé d'idempotence) : état `refunded`, aucune commande, stock et panier intacts. La page de retour l'explique (§6).

Chaque événement reçu est gardé dans `stripe_events` avec ce qu'il a produit (`confirmed`, `refund`, `doublon`, `ignoré : …`).

## 4. Signature verification

- Route : `POST /api/webhooks/stripe`. Pour cette seule route, le serveur garde le **corps brut** de la requête (octet pour octet), car la signature porte sur lui : un JSON décodé puis réencodé ne correspondrait plus.
- Vérification : `stripe.webhooks.constructEvent(corps brut, en-tête Stripe-Signature, STRIPE_WEBHOOK_SECRET)` du SDK officiel de Stripe. Il recalcule le HMAC-SHA256 de `horodatage.corps` avec la clé `whsec_…`, le compare en temps constant à la valeur `v1` de l'en-tête, et refuse un horodatage de plus de 5 minutes (protection contre le rejeu).
- **Signature absente, fausse, faite avec une autre clé, ou corps modifié** : réponse **400** `{ "error": "invalid_signature" }`, une ligne d'avertissement dans le journal du serveur, et **rien n'est traité ni enregistré**. Stripe considère l'envoi comme raté et réessaie ; un faux appel est simplement ignoré.
- Paiement non configuré (clés absentes) : 503 sur cette route.

Tests : signature absente, faite avec une autre clé, en-tête inventé, corps modifié après la signature (`server/test/payments.test.ts`, « webhook Stripe : signature »), et un appel avec une fausse signature en e2e.

## 5. Duplicate events

Stripe peut envoyer le même événement plusieurs fois (réponse perdue, nouvel essai). Il n'est traité qu'une fois :

1. Dans **une seule transaction SQLite**, le serveur insère l'identifiant de l'événement (`evt_…`) dans `stripe_events` (clé primaire) avec `INSERT OR IGNORE`.
2. Si la ligne existait déjà, c'est un doublon : réponse **200** `{ "duplicate": true }` (pour que Stripe arrête de le renvoyer), et rien d'autre.
3. Sinon, l'événement est traité dans la même transaction. Si le traitement échoue (erreur 500), toute la transaction est annulée, y compris l'enregistrement de l'identifiant : au prochain envoi, Stripe obtient un vrai traitement, pas un faux doublon.

Deuxième protection, pour deux événements **différents** sur le même paiement (`completed` puis `async_payment_succeeded`) : la commande n'est créée que si le paiement est encore `pending`. Ensuite, il est `paid` et l'événement est ignoré.

Les tests qui le montrent (`server/test/payments.test.ts`) :
- « un même événement reçu deux fois n'est traité qu'une fois » : le même webhook signé est envoyé deux fois. Les deux réponses sont 200, la seconde porte `duplicate: true`, une seule commande est créée, le stock n'est baissé qu'une fois et un seul `order_placed` est créé.
- « un autre événement pour le même paiement ne crée pas une deuxième commande ».

## 6. Failure cases

| Cas | Ce qui se passe | Ce que voit le villageois | Testé |
| --- | --- | --- | --- |
| **Carte refusée** | Stripe garde la page ouverte et envoie `payment_intent.payment_failed` ; le site note la raison, le paiement reste `pending` | Sur la page Stripe : « Votre carte a été refusée ». Il peut réessayer une autre carte ou revenir au site | Unitaire + e2e |
| **Paiement abandonné** (« Retour » sur la page Stripe) | Le site ferme la page chez Stripe (`expire`) pour qu'elle ne puisse plus être payée, puis passe le paiement à `cancelled` | « Paiement annulé. Aucun montant n'a été débité. Votre panier est intact. » | Unitaire + e2e |
| **Page laissée ouverte sans payer** | Stripe l'expire après 31 min et envoie `checkout.session.expired` : paiement `cancelled` | Le panier est toujours là | Unitaire |
| **Stock épuisé pendant le paiement** (un autre villageois a acheté le dernier) | Au webhook, le stock est revérifié : pas de commande, paiement remboursé | « Paiement remboursé : plus assez de stock au moment de confirmer : … Votre panier est intact. » | Unitaire |
| **Montant payé différent du panier** | Remboursé, pas de commande | « Paiement remboursé » | Unitaire |
| **Remboursement impossible** (Stripe injoignable à ce moment-là) | Paiement `refund_failed`, visible dans le back-office (« À rembourser »). À faire à la main dans le tableau de bord Stripe | « Le remboursement n'a pas encore pu être fait : l'équipe de Nook s'en occupe. » | Unitaire |
| **Webhook jamais reçu** (`stripe listen` arrêté, serveur éteint) | Le paiement reste `pending` et aucune commande n'est créée, même si Stripe a encaissé. Le site ne va pas chercher la réponse chez Stripe : seul le webhook confirme. Stripe renvoie l'événement plus tard (avec la CLI, seulement pendant qu'elle tourne) | « Paiement en cours de vérification », puis après 30 s : « Vous pouvez fermer cette page : si le paiement a été accepté, la commande sera confirmée dès que Stripe nous préviendra […] Vous ne serez pas débité deux fois. » Dans le back-office : « En attente du webhook » | Unitaire (rien n'est confirmé sans webhook) + web |
| **Stripe indisponible** au passage à la caisse | Paiement `failed`, aucune page ouverte | 503 : « Le paiement est momentanément indisponible. Votre panier est gardé : réessayez dans quelques minutes. » | Unitaire |
| **Paiement non configuré** (clés absentes ou clé de production) | Paiement désactivé, expliqué au démarrage du serveur | « Le paiement n'est pas configuré sur ce serveur » | Unitaire |
| **Double clic sur « Payer »** | Le bouton est désactivé pendant l'appel ; Stripe reçoit une clé d'idempotence par paiement | Une seule page | Non (relu dans le code) |

## 7. Local testing

Stripe ne peut pas joindre `localhost` directement. La **CLI Stripe** reçoit les webhooks du mode test et les transfère à la machine du développeur :

```bash
# une seule fois : installer la CLI (https://docs.stripe.com/stripe-cli), puis se connecter au compte de test
stripe login

# à chaque démonstration, dans un terminal à part (le site tourne avec npm run dev)
stripe listen --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,payment_intent.payment_failed --forward-to localhost:3001/api/webhooks/stripe
```

`stripe listen` affiche « Your webhook signing secret is whsec_… » : copier cette valeur dans `STRIPE_WEBHOOK_SECRET` du `.env`, puis relancer `npm run dev`. Elle reste en général la même d'une fois sur l'autre pour une même machine. Chaque webhook transféré s'affiche dans le terminal de la CLI avec la réponse du site (`200`, ou `400` si la clé ne correspond pas).

Le doublon ignoré est montré par les tests (§5). On peut aussi essayer de rejouer un événement avec `stripe events resend evt_…` (l'identifiant est affiché par `stripe listen`) : si la CLI le transfère, la réponse du site contient `"duplicate": true`.

**Démonstration de la confirmation en direct** : ouvrir « Mes commandes » dans un deuxième onglet (ou le back-office, vue « Ventes et stock », avec un compte de l'équipe), payer dans le premier avec `4242 4242 4242 4242`. La page de retour passe de « Paiement en cours de vérification » à « Commande confirmée » sans recharger, et la commande apparaît dans le deuxième onglet avec « Nouvelle commande confirmée : O-… ».

**Tests automatiques** : la CI n'a ni clé Stripe ni accès à Internet. Elle utilise donc un **faux Stripe local** (`mocks/stripe-test/server.mjs`, branché par `STRIPE_API_BASE`). Il répond aux trois appels du site (créer la page, la fermer, rembourser), affiche une page de paiement simplifiée marquée « simulée », et envoie des webhooks **signés comme Stripe** (même en-tête, même calcul), 1,5 s après le paiement. Le site les vérifie avec le vrai SDK de Stripe. Il ne sert qu'aux tests : la démonstration se fait avec le vrai Stripe en mode test.
