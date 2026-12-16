# Accessibilité (équipe Web)

## 1. Reference

Référence : **WCAG 2.2, niveau AA**, pour la boutique comme pour le back-office (§5).

Profils pour lesquels la boutique est conçue (`CONTRACT.md` §3), et ce qu'ils ont changé concrètement :

| Profil | Besoin | Ce que le site fait pour lui |
| --- | --- | --- |
| Tortimer, se méfie de l'ordinateur | Peu d'étapes, mots simples, savoir pourquoi on lui suggère quelque chose, l'ignorer facilement | Connexion avec un identifiant et un code à 4 chiffres ; préférences en une page, toutes facultatives (« Passer cette étape ») ; chaque suggestion affiche sa raison en clair ; bouton « Pas intéressé » sur chaque suggestion ; 4 suggestions par bloc au plus (6 pour les produits habituels) |
| Blathers, lecteur d'écran, voit très mal | Structure claire, texte grand et contrasté, tout annoncé | HTML sémantique (titres, listes, formulaires, `fieldset`) ; raison de la suggestion lue avec le produit ; ajout au panier annoncé ; textes en `rem` qui suivent la taille choisie dans le navigateur ; contrastes vérifiés |
| K.K., clavier seulement | Rien ne doit demander une souris | Lien d'évitement ; tout est atteignable et utilisable au clavier, focus toujours visible ; une seule étape de tabulation par carte produit |
| Gulliver, oublie tout | Retrouver ses produits habituels | « N'oubliez pas… » en tête de boutique ; dans le panier, « Vos produits habituels » avec « Tout ajouter au panier » en un clic |

## 2. Conventions applied

| Convention (critère WCAG) | Où | Comment c'est vérifié | État |
| --- | --- | --- | --- |
| Langue de la page (3.1.1) | `index.html` : `lang="fr"` | axe | Fait |
| Titres hiérarchisés, un seul `h1` par page (1.3.1, 2.4.6) | Toutes les pages | axe ; tests e2e (`getByRole('heading', { level: 1 })`) | Fait |
| Repères de page : en-tête, navigations nommées (« Rayons », fil d'Ariane, pagination), `main` (1.3.1) | `Layout.tsx`, fiche produit, catalogue, commandes | axe | Fait |
| Lien d'évitement « Aller au contenu » (2.4.1) | `Layout.tsx` | e2e `catalog.spec.ts` (navigation au clavier) | Fait |
| Tout utilisable au clavier, sans piège (2.1.1, 2.1.2) | Toutes les pages | e2e au clavier ; essais manuels | Fait |
| Focus visible : contour bleu de 3 px (2.4.7, 2.4.11) | `:focus-visible` dans `styles.css` ; carte produit entière entourée (`:focus-within`) | Essais manuels | Fait |
| Une seule étape de tabulation par carte produit | Catalogue, suggestions (lien sur le titre qui couvre la carte) | Essais manuels | Fait |
| Focus déplacé sur le titre ou le résultat après une étape (2.4.3) | Connexion (choix du PIN), inscription (identifiant reçu), première visite | Test unitaire (`preferences.test.tsx`) ; revue de code pour la connexion et l’inscription | Fait |
| Titre de l'onglet propre à la page (2.4.2) | Connexion, inscription, première visite, profil, fiche produit, panier, commandes | Tests unitaires | En partie (accueil et catalogue gardent le titre général) |
| Champs de formulaire étiquetés, consignes reliées (`aria-describedby`) (1.3.1, 3.3.2) | Connexion, inscription (PIN), préférences, quantités du panier | axe ; tests par rôle et nom accessible | Fait |
| Groupes de choix dans un `fieldset` avec `legend` (1.3.1) | Préférences (régimes, allergies, catégories) | axe | Fait |
| Saisie adaptée : clavier numérique et `autocomplete` pour le PIN (1.3.5) | `PinInput.tsx` | Revue de code | Fait |
| Erreurs annoncées en clair (`role="alert"`), sans dépendre de la couleur (3.3.1, 1.4.1) | Connexion, panier, chargements en échec | Tests unitaires et e2e (« un mauvais PIN affiche une erreur claire ») | Fait |
| Annonces polies, sans inonder (4.1.3) | Panier (« Lait ajouté au panier. 3 articles. »), bloc de suggestions, préférences enregistrées, résultats de recherche | Tests unitaires (zone `status`) | Fait |
| Contraste du texte ≥ 4,5:1 (1.4.3) | Palette : texte `#0d3b3e` (11:1 sur blanc), secondaire `#5f6f71` (5,2:1), actions `#cc3b37` (4,9:1 avec le blanc) | axe sur 10 pages et le bandeau, ordinateur et smartphone | Fait |
| Images décoratives ignorées (`alt=""`), le nom du produit est dans le texte (1.1.1) | Visuels produits, illustrations | axe ; revue de code | Fait |
| Icônes SVG cachées aux lecteurs d'écran (`aria-hidden`) | Logo, icônes | axe | Fait |
| Texte agrandi jusqu'à 200 % (1.4.4) | Tailles en `rem`, base à 100 % de la taille du navigateur | Essai manuel à formaliser | À vérifier |
| Pas de défilement horizontal sur smartphone (1.4.10) | Toutes les pages | e2e smartphone : largeur de la page = largeur de l'écran | Fait |
| Cibles d'au moins 44 px de haut (2.5.8) | Boutons, liens du menu, quantités (`2.75rem`) | Revue de code | Fait |
| Animations coupées si l'utilisateur le demande (2.3.3) | `prefers-reduced-motion` dans `styles.css` | Revue de code | Fait |
| Contenu identifié sans la couleur (1.4.1) | Rupture de stock écrite en toutes lettres, raison des suggestions en texte | Revue de code | Fait |
| Bandeau de consentement lu en premier, sans bloquer la page ; « Tout accepter » et « Tout refuser » de même apparence ; focus placé sur le contenu une fois le choix fait ; cases avec une description reliée (`aria-describedby`) | `ConsentBanner.tsx`, `ConsentForm.tsx` | axe (e2e `consent.spec.ts`) ; tests unitaires (focus, noms accessibles) | Fait |
| Tableau des actions avec légende (`caption`) et en-têtes (`th scope`), défilement horizontal au clavier sur smartphone ; effacement confirmé dans la page (pas de fenêtre), focus sur le champ, erreur annoncée, « Annuler » rend le focus, titre de confirmation focalisé | `MyDataPage.tsx` | axe (e2e `mydata.spec.ts`) ; tests unitaires | Fait |
| Paiement : bouton « Payer 1 586 clochettes » qui dit le montant, consigne reliée (`aria-describedby` : mode test, 1 clochette = 1 centime) ; page de retour dont le titre dit l'état (« Paiement en cours de vérification », « Commande confirmée »…) ; le passage à « Commande confirmée » est annoncé une fois (`role="status"`) sans déplacer le focus ; indicateur d'attente doublé d'une phrase et arrêté si les animations sont réduites ; page Stripe hébergée (accessibilité assurée par Stripe, non testée par nous) | `CartPage.tsx`, `PaymentPage.tsx` (D-32) | axe (e2e `payment.spec.ts`) ; tests unitaires (`payment.test.tsx`) | Fait |
| Mode hors ligne : bandeau sous l'en-tête dans une zone `role="status"` toujours présente (« Vous êtes hors ligne. » puis « Connexion revenue. »), annoncé sans déplacer le focus ; il dit ce qui marche et ce qui ne marche pas ; chaque changement du panier fait hors ligne est annoncé (« …, hors ligne, ce sera envoyé au retour de la connexion »), puis l'envoi (« Connexion revenue : 2 changements du panier envoyés. ») ; le bouton « Payer » désactivé dit pourquoi (`aria-describedby`) ; les erreurs sans connexion sont en français | `OfflineBanner.tsx`, `lib/cart.tsx`, `CartPage.tsx` (D-36) | axe hors ligne (e2e `offline.spec.ts`) ; tests unitaires (`offline.test.tsx`) | Fait |
| Panier partagé : le code s'affiche en grand et est épelé pour les lecteurs d'écran (« K 7 P X 2 M ») ; saisie sans distinction de casse, espaces acceptés ; champ étiqueté, consigne reliée, focus placé dans le champ, erreur annoncée ; arrivée ou départ d'un membre et modification par un autre membre annoncés poliment (« V-0044 a modifié le panier partagé. 3 articles dans le panier. ») ; chaque ligne dit qui l'a ajoutée ; l'invité lit pourquoi il n'y a pas de bouton « Payer » | `SharedCartPanel.tsx`, `CartPage.tsx` (D-35) | axe (e2e `shared-cart.spec.ts`) ; tests unitaires (`sharedCart.test.tsx`) | Fait |
| Aide au budget : champ étiqueté, consigne reliée (`aria-describedby`), focus placé dans le champ, erreur annoncée (`role="alert"`) ; l'état (« Il vous reste… », « Budget dépassé de… ») est écrit en toutes lettres, la jauge est décorative (`aria-hidden`) ; chaque bouton « Remplacer » dit quoi et par quoi (« Remplacer Baguette de Coral Bay Gourmet par Baguette de Flowshopper Basics ») ; le remplacement est annoncé dans la zone du panier | `BudgetSection.tsx` (D-34) | axe (e2e `budget.spec.ts`) ; tests unitaires (`budget.test.tsx`) | Fait |
| Graphiques avec tableau équivalent (1.1.1, 1.3.1) | Back-office (`web/src/backoffice/charts.tsx`) | axe (e2e `backoffice.spec.ts`) ; tests unitaires (tableaux nommés par leur légende) | Fait |

## 3. Manual tests

### Noir et blanc (1.4.1, utilisation de la couleur)

Fait le 05/12/2026 (Arezki LOUNIS) : quatre pages affichées entièrement en niveaux de gris. **Résultat : réussi.** Aucune information ne passe par la couleur seule.

| Page | Ce qui reste compris sans couleur | Capture |
| --- | --- | --- |
| Catalogue (rayon Bébé) | « Rupture de stock » écrit en toutes lettres, bouton « Indisponible » différent de « Ajouter au panier », rayon en cours souligné | [catalogue](img/noir-et-blanc/catalogue.png) |
| Fiche produit | « En stock » écrit à côté de la pastille, Nutri-Score écrit (« Nutri-Score C »), allergènes en texte | [fiche produit](img/noir-et-blanc/fiche-produit.png) |
| Panier avec budget | « Budget dépassé de 212 clochettes » écrit ; la jauge n'est qu'un dessin en plus | [panier](img/noir-et-blanc/panier.png) |
| Back-office, alertes | Gravité écrite (« Critique », « À surveiller ») ; alerte vue = bordure en pointillés et « Vue par S-0001 », pas seulement une couleur | [back-office](img/noir-et-blanc/back-office.png) |

### Lecteurs d'écran

| Lecteur d'écran | Appareil et navigateur | Parcours | Résultat |
| --- | --- | --- | --- |
| NVDA | PC Windows | Se connecter, écouter les suggestions et leur raison, ajouter au panier, entendre l'annonce, écouter le panier | Réussi (05/12/2026, Arezki LOUNIS) : tout est lu, rien de bloquant |
| NVDA | PC Windows | Première visite : déclarer ses préférences, passer l'étape | Réussi (05/12/2026, Arezki LOUNIS) |
| TalkBack | Smartphone Android, Chrome | Même parcours, plus « Tout ajouter au panier » depuis les produits habituels | Pas fait avant la soutenance |

Limite : un seul testeur, qui connaît le site. Un essai avec une personne qui utilise un lecteur d'écran au quotidien reste à faire.

## 4. Automated checks

| Outil | Ce qu'il couvre | Où il tourne |
| --- | --- | --- |
| axe-core (`@axe-core/playwright`), règles WCAG 2.0, 2.1 et 2.2 niveaux A et AA | Contrastes, étiquettes, structure, rôles et attributs ARIA, noms accessibles, langue. Pages : accueil (avec suggestions, puis avec le bandeau de consentement), fiche produit, connexion, inscription, première visite, panier, mes commandes, détail d'une commande, « Vos données et vos choix », « Mes données », les 4 vues du back-office et le détail d'un villageois | Tests e2e, sur ordinateur et sur smartphone, dans la CI à chaque push : une violation fait échouer la CI |
| Playwright | Navigation au clavier (lien d'évitement, ordre), page sans débordement sur smartphone | Tests e2e, dans la CI |
| Testing Library | Les tests cherchent les éléments par rôle et nom accessible, comme un lecteur d'écran : un bouton sans nom ou un champ sans étiquette fait échouer le test | Tests unitaires du site, dans la CI |

Ces outils trouvent environ un tiers des problèmes possibles : ils ne remplacent pas les essais avec un lecteur d'écran (§3).

## 5. Back-office

En place depuis le 02/12/2026 (D-28).

- **Chaque graphique a son tableau** : le dessin (barres en CSS, histogramme en SVG) est masqué aux lecteurs d'écran (`aria-hidden`), et un tableau avec légende (`caption`) et en-têtes (`th scope="col"`) donne les mêmes chiffres juste en dessous. Pour l'histogramme des 24 heures, le tableau est dans un `details` « Voir les 24 heures en tableau », pour ne pas allonger la page.
- **Chiffres clés** dans une liste de définitions (`dl`), lue comme « Commandes, 2 342 ».
- **Navigation** du back-office nommée (« Back-office »), vue en cours signalée par `aria-current="page"` ; un titre `h1` et un titre d'onglet propres à chaque vue.
- **Tableaux larges** dans une zone qui défile au clavier sur smartphone (`role="region"`, nommée par la légende, `tabIndex=0`).
- **Mises à jour en direct, annoncées sans inonder** (D-31) : la vue ouverte se recharge toute seule quand ses données changent ; le serveur regroupe les changements (au plus un message toutes les 2 s), et la page n'annonce « Données mises à jour en direct à 15:05 » qu'au plus une fois toutes les 30 s, dans une zone `aria-live="polite"`. « Actualiser » annonce toujours « Données à jour à 15:05 ».
- **État de la connexion** écrit en toutes lettres à côté d'« Actualiser » (« En direct », « Connexion… », « Hors ligne, reconnexion… »), pas seulement par la couleur de la pastille ; c'est une zone `role="status"`, donc une coupure est annoncée.
- **Filtres** (période, sessions simulées) : vrais `select` et `checkbox` étiquetés.
- **Alertes** (bonus, D-33) : zone repère « Alertes » (`aside` nommé) en tête de chaque vue. La gravité est écrite en toutes lettres (« Critique », « À surveiller »), en plus de la couleur ; une alerte vue garde son texte en contraste normal (bordure en pointillés, pas de transparence). Une nouvelle alerte critique est annoncée tout de suite (`role="alert"`), les autres changements poliment (`role="status"`), sans déplacer le focus. Le bouton « Vu » porte le titre de l'alerte dans son nom accessible (« Vu : Rupture : Ketchup 500 g »). Vérifié par axe (e2e `alerts.spec.ts`) et les tests unitaires (`alerts.test.tsx`).

Dans « Mes commandes », une commande confirmée dans un autre onglet est annoncée une fois (« Nouvelle commande confirmée : O-024836. ») et marquée « Nouvelle » dans le tableau, sans recharger ni déplacer le focus.

Dans la boutique : quand le produit d'une fiche ouverte passe en rupture (ou revient), la page l'annonce une fois (« Ce produit vient de passer en rupture de stock. »), sans déplacer le focus.

Dans la boutique, la même règle s'applique : une seule annonce par action (« … ajouté au panier », « Préférences enregistrées »), jamais à chaque rafraîchissement.

## 6. Known limits

| Limite | Qui est gêné |
| --- | --- |
| Aucun essai avec un vrai lecteur d'écran pour l'instant | Blathers : des défauts que les outils automatiques ne voient pas sont possibles |
| Changer de page ne déplace pas le focus et n'annonce pas la nouvelle page (sauf connexion, inscription, première visite) | Utilisateurs de lecteur d'écran : il faut revenir au début pour entendre le titre |
| Le titre de l'onglet ne change pas sur l'accueil et le catalogue | Utilisateurs de lecteur d'écran qui naviguent entre onglets |
| Le catalogue est en anglais (noms des produits) et la recherche ne comprend pas le français | Tortimer et tous les villageois qui cherchent en français |
| Texte agrandi à 200 % pas encore vérifié de façon formelle | Blathers |
