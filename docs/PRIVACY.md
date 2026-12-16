# Données personnelles (équipe Web)

> État au 04/12/2026 : les **consentements** (D-26), la page **« Mes données »** avec l'effacement (D-27), le **back-office pseudonymisé** avec ses rôles (D-28) et le **paiement** Stripe en mode test (D-32) sont en place.

## 1. Data register

| Donnée | Finalité | Base légale (RGPD art. 6) | Où elle est stockée | Durée de conservation | Qui y accède |
| --- | --- | --- | --- | --- | --- |
| Identifiant du compte (`V-0042`, `S-0001`) et rôle | Savoir à qui sont le panier, les commandes, les préférences | Exécution du contrat (1.b) | Base du site, table `accounts` | Tant que le compte existe | Le villageois ; l'équipe de Nook (pseudonymisé) |
| Empreinte du code PIN (scrypt + sel), essais ratés, blocage | Connexion | Exécution du contrat (1.b) | `accounts` | Tant que le compte existe | Personne (le PIN lui-même n'est jamais stocké) |
| Session (empreinte du jeton, date d'expiration) | Rester connecté 30 jours | Exécution du contrat (1.b) | `sessions` ; le jeton est dans un cookie `httpOnly` | 30 jours, supprimée à la déconnexion | Personne |
| Panier | Préparer la commande | Exécution du contrat (1.b) | `cart_items` | Jusqu'à la commande ou au vidage | Le villageois |
| Copie hors ligne sur l'appareil du villageois (D-36) | Consulter les pages déjà vues et modifier le panier sans connexion | Demande du villageois (il utilise le site) ; aucune donnée ne part ailleurs | Navigateur seulement : réponses de l'API déjà consultées (Cache Storage) et changements du panier en attente (`localStorage`) ; jamais le paiement, le back-office ni l'export « Mes données » | Jusqu'à la déconnexion (tout est effacé de l'appareil), ou jusqu'à l'envoi pour les changements du panier | Le villageois, sur son appareil |
| Panier partagé : membres et auteur de chaque ligne (D-35) | Faire ses courses à plusieurs | Demande des villageois concernés : le créateur partage, chaque invité rejoint lui-même avec le code (6.1.b) | `shared_carts`, `shared_cart_members`, `cart_items.added_by` | Jusqu'à l'arrêt du partage, le départ du membre ou l'effacement de son compte | Les membres du même panier partagé voient seulement l'identifiant `V-…` des autres et ce qu'ils ont ajouté ; rien n'est envoyé au service de recommandation |
| Budget de courses (aide au budget, D-34) | Dire ce qu'il reste et proposer des produits moins chers | Demande du villageois, qui le fixe et le retire lui-même (6.1.b : service qu'il demande) | `accounts.budget_bells` ; **jamais envoyé au service de recommandation** ; dans « Mes données » | Jusqu'à ce qu'il le retire ou efface son compte | Le villageois seul (ni l'équipe de Nook, ni le service) |
| Commandes (historique fourni + commandes du site) | Exécuter et retrouver les commandes ; recommandations | Exécution du contrat (1.b) ; obligation légale de conservation comptable (1.c) pour les vraies commandes | `orders`, `order_lines` | Historique : durée du projet ; vraies commandes : 10 ans (comptabilité). Après un effacement, gardées sous un pseudonyme aléatoire (`E-…`), sans lien avec la personne | Le villageois ; l'équipe de Nook (pseudonymisé) ; service de recommandation |
| Préférences déclarées (régimes, allergies, catégories préférées) | Adapter les suggestions | Consentement « suggestions personnalisées » (1.a) ; les allergies sont des données de santé (art. 9) : consentement explicite (9.2.a) | `villagers` ; copie au service de recommandation seulement avec ce consentement | Jusqu'à modification ou effacement par le villageois | Le villageois ; service de recommandation |
| Événements de navigation (fiches vues, recherches, ajouts au panier, réactions aux suggestions) | Recommandations | Consentement « suggestions personnalisées » (1.a) | `events` ; copie au service de recommandation | À définir (proposition : 13 mois) | Service de recommandation ; l'équipe de Nook dans le back-office (pseudonymisé) |
| Statistiques d'usage (`feature_used` : fonction utilisée) | Analytics produit | Consentement « statistiques d'usage » (1.a) | `events`, jamais envoyées au service | À définir (proposition : 13 mois) | L'équipe de Nook dans le back-office (chiffres agrégés) |
| Demande d'effacement à transmettre au service (identifiant, date) | Prévenir le service de recommandation même s'il est en panne au moment de l'effacement | Obligation légale (1.c, art. 17 et 19) | `erasures` | Supprimée dès que le service a confirmé | Personne (envoi automatique) |
| Clé des pseudonymes du back-office | Afficher un pseudonyme stable à la place de l'identifiant | Intérêt légitime (1.f) ; sécurité (art. 32) | `meta`, tirée au hasard au premier démarrage | Tant que le site existe | Personne (jamais affichée ni envoyée) |
| Dernier numéro de villageois attribué | Ne jamais redonner l'identifiant d'un compte effacé | Intérêt légitime (1.f) | `meta` | Tant que le site existe | Personne (un nombre, sans lien avec une personne) |
| Consentements (choix, date, version du texte) | Respecter le choix et pouvoir prouver qu'il a été donné | Obligation légale (1.c, art. 7.1) | `consents` pour un compte ; `localStorage` du navigateur pour un visiteur | Tant que le compte existe ; dans le navigateur jusqu'à ce qu'il soit effacé | Le villageois |
| Événements refusés (contenu brut et raison) | Repérer les écarts au contrat | Intérêt légitime (1.f) | `rejected_events` | À définir (proposition : 30 jours) | Équipe technique |
| Identifiant de session d'onglet (aléatoire) | Relier les événements d'un même onglet, même sans compte | Suit le consentement des événements | `sessionStorage` du navigateur, effacé à la fermeture de l'onglet | Durée de l'onglet | Personne d'autre |
| Journal technique du serveur (adresse IP, URL, code de réponse) | Diagnostiquer les erreurs | Intérêt légitime (1.f) | Sortie du terminal, **pas** en base | Durée du processus | Équipe technique |
| Paiement (état, montant, produits achetés, identifiant de la page Stripe, raison d'un refus) | Payer la commande, prouver un paiement, rembourser | Exécution du contrat (1.b) ; obligation légale de conservation comptable (1.c) pour de vrais paiements | `payments` (et `stripe_events` : identifiants des événements Stripe déjà traités). La carte est saisie et gardée **chez Stripe uniquement** | Comme les commandes. Après un effacement, rattaché au même pseudonyme `E-…` | Le villageois (page de retour) ; l'équipe de Nook (pseudonymisé, vue « Ventes et stock ») ; Stripe |

## 2. Minimization

Ce que nous avons choisi de **ne pas** collecter :

- **Ni nom, ni e-mail, ni adresse, ni téléphone** : la connexion se fait avec l'identifiant et un code PIN (D-13). Une épicerie de démonstration n'en a pas besoin, et un e-mail demanderait un service externe interdit par le sujet.
- **Pas de date de naissance, de sexe ou de photo**.
- **Aucune préférence devinée** : seules les préférences que le villageois déclare sont envoyées au service, jamais ce que le site pourrait déduire de ses achats (D-25, exigence du sujet).
- **Pas d'adresse IP ni d'appareil dans les événements** : seulement un identifiant aléatoire d'onglet.
- **Les comptes de l'équipe de Nook ne sont jamais envoyés** au service de recommandation : leur `user_id` devient `null` (D-23).
- **Seuls les champs du contrat** partent vers le service : le contenu complet reste dans notre base.
- **Pas de numéro de carte** : il est saisi sur la page hébergée par Stripe et ne passe jamais par notre site ni notre serveur. Stripe ne reçoit de nous que les noms des produits, les quantités, le montant et l'identifiant aléatoire du paiement (`P-…`) : ni identifiant de villageois, ni nom, ni e-mail.

## 3. Consents

En place depuis le 02/12/2026 (D-26).

| Consentement | Ce qu'il permet | Si le villageois refuse |
| --- | --- | --- |
| Suggestions personnalisées | Événements de navigation et préférences déclarées envoyés au service ; suggestions personnelles (« N'oubliez pas… », « Sélectionnés pour vous », produits habituels, recherche triée selon ses habitudes) | Il garde « Populaire sur l'île » et « Vous aimerez aussi » (produits proches de la fiche ouverte), calculés sans son identifiant ; aucun événement de navigation n'est enregistré ; ses préférences restent sur le site |
| Statistiques d'usage | Événement `feature_used` (fonction utilisée), gardé sur le site | Rien ne change pour lui ; aucune statistique n'est enregistrée |

- **Quand** : un bandeau à la première visite, en haut de la page (lu en premier par un lecteur d'écran), qui ne bloque pas la boutique. « Tout accepter » et « Tout refuser » ont la même apparence ; « Choisir » ouvre les deux cases, décochées par défaut. Le choix est redemandé quand le texte change (numéro de version).
- **Tant que rien n'est choisi, rien n'est envoyé** : `track()` (`web/src/lib/tracking.ts`) oublie tout événement dont le consentement n'est pas donné.
- **Stockage** : visiteur, dans le navigateur (`localStorage`, avec la version du texte) ; villageois, en base (`consents` : choix, date, version), via `PUT /api/me/consents`. À la connexion, le choix fait comme visiteur est repris pour le compte s'il n'en a pas encore.
- **Vérifié aussi par le serveur** : un événement d'un compte sans le consentement correspondant est refusé, et seul son type est gardé avec la raison (pas son contenu). L'envoi au service ne prend que les événements des comptes qui ont accepté, et jamais les statistiques.
- **Retrait** : depuis « Vos données et vos choix » (lien en bas de chaque page) ou « Mon profil ». Les événements encore dans la file du navigateur sont oubliés, et ceux pas encore envoyés au service sont supprimés de la base : ils ne partiront jamais. Ce qui a déjà été envoyé est effacé par la page « Mes données » (§5).
- **Sans consentement** : le compte, la session, le panier, la commande et le paiement (exécution du contrat), et l'événement `order_placed` (`CONTRACT.md` §4). Il part au service de recommandation même sans consentement, pour qu'il sache quels produits se vendent et lesquels tombent en rupture ; mais **sans `user_id`** si le villageois a refusé les suggestions personnalisées : la vente est comptée sans savoir qui a acheté (D-32).

## 4. Pseudonymization and roles

En place depuis le 02/12/2026 (D-28), dans le back-office (`/equipe`).

**Pseudonymisation** : un villageois y apparaît comme « Villageois 3dd979e1 », jamais sous son identifiant. Le pseudonyme est une empreinte HMAC-SHA256 de l'identifiant avec une clé secrète tirée au hasard au premier démarrage (gardée dans `meta`, jamais affichée ni envoyée) : il reste le même d'une visite à l'autre, mais ne permet pas de retrouver l'identifiant sans la clé. Le serveur retrouve le villageois derrière un pseudonyme ; le navigateur ne reçoit que le pseudonyme (vérifié par les tests : aucune réponse du back-office ne contient d'identifiant `V-…`). Les événements affichés montrent `user_id: pseudonyme …` à la place de l'identifiant.

**Rôles** (définis dans `STAFF_ACCOUNTS`, vérifiés par le serveur à chaque requête) :

| Rôle | Ventes et stock | Données d'un villageois | Flux de données | Recommandations et usage |
| --- | --- | --- | --- | --- |
| Gérant (Tom Nook) | Oui | Oui, sous pseudonyme | Oui | Oui |
| Employé | Oui | Non | Non | Non |
| Villageois | Non | Non (il voit les siennes sur « Mes données ») | Non | Non |

L'employé n'a accès à aucune donnée sur les villageois : seulement aux produits et aux ventes agrégées. Les **alertes** du back-office (D-33) suivent les mêmes règles : elles ne nomment jamais un villageois (produit, numéro de commande ou de paiement seulement) ; celles sur le service et le flux de données sont réservées au gérant ; « Vu » enregistre l'identifiant du membre de l'équipe (`S-0001`), pas d'un villageois. Aucun rôle ne voit l'identifiant d'un villageois ; une demande d'accès ou d'effacement passe par le villageois lui-même (« Mes données »).

Déjà en place avant : le rôle (`villager` ou `staff`) est enregistré avec le compte et vérifié côté serveur ; le panier et les préférences refusent les comptes de l'équipe (403), et « Mes commandes » ne montre que les commandes du compte connecté.

## 5. Villagers' rights

En place depuis le 02/12/2026 (D-27) : page **« Mes données »** (`/mes-donnees`), pour le villageois connecté, accessible en bas de chaque page, depuis « Mon profil » et depuis « Vos données et vos choix ».

**Accès** : la page montre son identifiant et la date de création du compte, son panier, le nombre de ses commandes (avec un lien vers elles), ses consentements, ses préférences déclarées, et un tableau de ses 50 dernières actions enregistrées (date, action, produit ou recherche, et si elle a été partagée avec le service de recommandation, est en attente, ou reste sur le site). `GET /api/me/data`.

**Effacement** : bouton « Effacer mon compte… », qui explique ce qui est supprimé et ce qui est gardé, puis demande de retaper son identifiant (`DELETE /api/me`, confirmation vérifiée aussi par le serveur). En une seule transaction :

- supprimés : le compte et son code, les sessions (déconnexion immédiate), le panier, les préférences, les consentements, tous ses événements, et les événements refusés qui contenaient son identifiant ;
- retiré du panier partagé qu'il avait rejoint (ou partage arrêté s'il l'avait créé), et son identifiant effacé des lignes qu'il y avait ajoutées (D-35) ;
- gardés : ses commandes et ses paiements, pour la comptabilité, mais rattachés à un pseudonyme aléatoire (`E-3f9a…`) : les ventes du back-office restent justes, plus rien ne les relie à lui ;
- l'identifiant n'est jamais redonné à un nouveau villageois, et le compte n'est pas recréé au redémarrage.

**Côté service de recommandation** : `DELETE /villagers/{id}` (`CONTRACT.md` §6) est envoyé tout de suite (800 ms au plus). Si le service ne répond pas, la demande attend dans la table `erasures` et repart automatiquement avec l'envoi des événements, jusqu'à confirmation (204, ou 404 s'il ne connaissait pas ce villageois) ; elle est alors supprimée. La page dit au villageois si le service a déjà effacé ses données ou s'il le sera dès qu'il répondra.

**Rectification** : les préférences se modifient dans « Mon profil », les consentements dans « Vos données et vos choix ».

## 6. Third parties

| Destinataire | Ce qui est envoyé | Pourquoi |
| --- | --- | --- |
| Service de recommandation (équipe AI, sur nos machines) | Seulement pour un villageois qui accepte les suggestions personnalisées : son identifiant `V-…`, ses événements avec les seuls champs du contrat, ses préférences déclarées, ses recherches à réordonner. Sans ce consentement : aucune donnée sur lui (les suggestions générales sont demandées sans identifiant) | Calculer les suggestions. Aucun nom, contact ou adresse IP. Les comptes de l'équipe de Nook ne sont jamais envoyés |
| Stripe (mode test) | Noms des produits, quantités, montant, identifiant aléatoire du paiement `P-…` (jamais l'identifiant du villageois) ; la carte est saisie directement chez Stripe | Encaisser le paiement (page hébergée), envoyer le webhook de confirmation, rembourser. Mode test : aucun vrai paiement |

Aucun autre service externe : polices et illustrations sont installées avec le site, sans appel à un tiers.

## 7. GDPR compliance

| Principe | Où on en est |
| --- | --- |
| Licéité | Base légale documentée pour chaque donnée (§1) ; deux consentements séparés, aucun événement avant le consentement correspondant, refus aussi simple que l'accord (§3) |
| Limitation des finalités | Les événements servent aux recommandations et aux analytics, rien d'autre ; le service ne reçoit que ce dont il a besoin |
| Minimisation | Aucune donnée d'identité réelle (§2) ; préférences seulement déclarées |
| Exactitude | Le villageois modifie ses préférences à tout moment |
| Conservation | Sessions limitées à 30 jours. Manque : purge automatique des événements et des sessions expirées (à venir) |
| Sécurité | Back-office pseudonymisé, accès limité par rôle (§4) ; PIN haché avec scrypt et un sel ; jeton de session haché en base ; cookie `httpOnly` et `SameSite=Lax` ; blocage après 5 erreurs ; rôle vérifié côté serveur ; base hors de git |
| Droits | Accès, rectification et effacement depuis le site, effacement transmis au service de recommandation, même en panne (§5) |

## 8. Known limits

Ce qu'il manquerait à une vraie boutique, en plus des parties à venir ci-dessus :

- Une vraie authentification (le PIN à 4 chiffres et la reprise d'un compte de l'historique ne suffiraient pas).
- Le HTTPS partout (`COOKIE_SECURE=true`) et une base chiffrée.
- Un registre des traitements tenu par un responsable, une analyse d'impact (les allergies sont des données de santé) et un contrat de sous-traitance avec Stripe et l'hébergeur.
- Une durée de conservation appliquée automatiquement à chaque table.
- Une procédure pour les demandes d'accès et d'effacement faites hors du site, et un export des données dans un format lisible par une machine (portabilité).
- L'historique fourni par le sujet existe aussi chez l'équipe AI (CSV) : ce qu'elle en fait après un effacement reste à valider avec elle (`CONTRACT.md`, point 3).
- Pour un visiteur sans compte, le consentement n'est vérifié que par son navigateur : le serveur ne peut pas le contrôler.
