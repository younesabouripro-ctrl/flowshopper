# Bonus de l'équipe Web

Les quatre pistes de bonus Web proposées au kick-off sont faites. Chacune a sa décision, ses tests unitaires et ses parcours de bout en bout (ordinateur et smartphone, contrôlés par axe), et elle est décrite dans les documents du site.

| Bonus | Ce que ça fait | Où le voir | Décision | Tests |
| --- | --- | --- | --- | --- |
| Alertes du back-office | Rupture et stock bas juste après une vente, service de recommandation injoignable, événements refusés, paiement à rembourser ou revenu de Stripe sans webhook : poussés en direct à l'équipe de Nook, réglés d'eux-mêmes, « Vu » | `/equipe` (compte `S-0001`), en tête de chaque vue | D-33 | `server/test/alerts.test.ts`, `web/test/alerts.test.tsx`, `e2e/alerts.spec.ts` |
| Aide au budget | Budget du villageois, ce qu'il reste, produits équivalents moins chers (fonction `similar` du service, sinon même produit d'une autre marque), remplacement d'un clic ; allergènes et régimes respectés ; budget jamais envoyé au service | `/panier`, section « Mon budget » | D-34 | `server/test/budget.test.ts`, `web/test/budget.test.tsx`, `e2e/budget.spec.ts` |
| Panier partagé | Partage du panier par un code de 6 caractères, remplissage à plusieurs en direct, qui a ajouté quoi, seul le créateur paie, l'invité retrouve son panier en partant | `/panier`, section « Panier partagé » | D-35 | `server/test/sharedCart.test.ts`, `web/test/sharedCart.test.tsx`, `e2e/shared-cart.spec.ts` |
| Mode hors ligne | Site installable ; pages, fiches et photos déjà vues lisibles sans connexion ; panier modifiable hors ligne, changements envoyés au retour ; paiement désactivé hors ligne ; tout est effacé de l'appareil à la déconnexion | Site construit : `npm run build -w web && npm run preview -w web`, puis couper le réseau (outils de développement du navigateur, onglet Réseau, « Hors ligne ») | D-36 | `web/test/offline.test.tsx`, `e2e/offline.spec.ts` |

## Démonstration rapide

1. **Alertes** : ouvrir `/equipe` avec `S-0001` dans un onglet ; dans un autre, un villageois paie le dernier exemplaire d'un produit. L'alerte « Rupture » apparaît sans recharger. Arrêter `stripe listen`, payer : 2 minutes après le retour sur le site, l'alerte « Paiement sans confirmation de Stripe » rappelle de le relancer.
2. **Budget** : dans `/panier`, « Fixer un budget » plus bas que le total ; les produits moins chers apparaissent avec l'économie ; « Remplacer ».
3. **Panier partagé** : « Partager ce panier », donner le code à un autre villageois (autre navigateur) qui le rejoint ; ses ajouts apparaissent en direct, avec « Ajouté par V-… ». Lui n'a pas de bouton « Payer ».
4. **Hors ligne** : sur le site construit, parcourir l'accueil, une fiche et le panier, puis couper le réseau et recharger : la page s'affiche avec le bandeau « Vous êtes hors ligne. » ; ajouter un produit ; rétablir le réseau : « Connexion revenue : 1 changement du panier envoyé. »

## Ce qui n'est pas fait

- Pas de réapprovisionnement dans le back-office : une alerte de rupture reste ouverte tant que le stock n'est pas remonté.
- Le panier partagé n'a qu'un payeur (pas de paiement réparti entre les membres).
- Hors ligne, une page jamais consultée sur l'appareil n'est pas disponible, et « Tout ajouter », le remplacement de l'aide au budget et le paiement demandent une connexion.
