# Simulateur de trafic

Le sujet ne fixe pas les sections de ce document. En place depuis le 04/12/2026 (D-30).

## 1. Purpose

Faire vivre la boutique pendant la démonstration et remplir le back-office : des villageois simulés naviguent, cherchent, ajoutent au panier, cliquent ou écartent des suggestions, comme le feraient de vrais villageois. Le simulateur passe par l'API du site, exactement comme le navigateur : il exerce donc toute la chaîne (site, envoi des événements, service de recommandation, back-office).

Aucune décision produit n'est tirée de ces sessions : elles sont marquées « simulées » et exclues par défaut du back-office (`INSTRUMENTATION.md` §6).

## 2. Profiles

Profils du simulateur, proposés au contrat (`CONTRACT.md` §3) et tirés des profils de conception :

| Profil | Part des sessions | Connecté | Ce qu'il fait |
| --- | --- | --- | --- |
| Habitué (Gulliver) | 35 % | Oui | Regarde « N'oubliez pas… », ouvre 1 ou 2 suggestions et les ajoute souvent au panier ; voit « Sélectionnés pour vous » (en écarte parfois une) ; refait son panier habituel (« Tout ajouter ») 6 fois sur 10 |
| Explorateur | 25 % | Oui | Parcourt 2 rayons, ouvre 2 à 4 fiches par rayon (avec « Vous aimerez aussi », parfois cliqué), fait 1 ou 2 recherches, ajoute quelques produits, en retire parfois un |
| Pressé (Tortimer) | 25 % | Oui | Écarte 1 ou 2 suggestions de l'accueil (« Pas intéressé »), fait une recherche, ajoute le premier résultat en stock |
| Visiteur | 15 % | Non | Regarde « Populaire sur l'île », ouvre 1 à 3 fiches, cherche parfois |

**Consentements**, tirés pour chaque session : 60 % acceptent tout, 20 % seulement la personnalisation, 20 % refusent tout. Comme le vrai site, le simulateur n'envoie aucun événement sans le consentement correspondant : une session qui refuse tout n'envoie rien, et ses suggestions ne sont pas personnalisées.

**Villageois joués** : un villageois de l'historique au hasard (`V-0001` à `V-1000`), pour que ses suggestions reposent sur ses vraies commandes. Le simulateur ne touche ni à son code, ni à son panier, ni à ses consentements : il utilise une session à part (voir §4).

Les recherches viennent d'une liste de termes courants en anglais (le catalogue est en anglais) : milk, bread, cheese, coffee…

## 3. Marking simulated traffic

- Chaque événement porte `"simulated": true` (champ du contrat, `CONTRACT.md` §4), enregistré dans `events.simulated`.
- Le serveur impose ce marquage : tout événement envoyé depuis une session du simulateur est marqué simulé, quoi qu'il contienne.
- Les identifiants de session commencent par `sim-`.
- Le back-office exclut ces sessions par défaut (case « Exclure les sessions simulées » sur « Flux de données » et « Recommandations et usage ») et affiche leur nombre.
- Le service de recommandation les reçoit avec `simulated: true` et peut les ignorer pour entraîner ses modèles.

## 4. Launch

1. Dans le `.env`, définir une clé (n'importe quel texte), puis relancer le site pour qu'il la lise :
   ```
   SIMULATOR_KEY=demo-simulateur
   ```
2. Le site doit tourner (`npm run dev`), avec le service de recommandation ou son mock.
3. Dans un autre terminal :
   ```bash
   npm run simulate                          # 40 sessions, environ 150 ms entre deux actions
   npm run simulate -- --sessions 200 --delay 0 --seed 42
   ```

| Option | Rôle | Par défaut |
| --- | --- | --- |
| `--sessions` | Nombre de sessions | `40` |
| `--concurrency` | Sessions en parallèle | `4` |
| `--delay` | Pause moyenne entre deux actions, en ms (`0` : le plus vite possible) | `150` |
| `--seed` | Graine : la même graine rejoue le même trafic | au hasard |
| `--site` | Adresse de l'API du site | `http://localhost:` + `PORT` |

Le simulateur affiche chaque session (profil, villageois, consentements, nombre d'événements), puis un résumé : sessions par profil, événements envoyés, acceptés et refusés.

**Sécurité** : la route `POST /api/simulator/session` n'existe que si `SIMULATOR_KEY` est défini, et demande cette clé (en-tête `X-Simulator-Key`, comparaison à temps constant). Sans clé, personne ne peut se faire passer pour un villageois. À ne jamais définir en production.

## 5. Known limits

- Le simulateur envoie les mêmes événements que le site, mais ne remplit pas le vrai panier et ne passe pas commande : il n'y a donc ni `order_placed` simulé, ni stock décrémenté (le paiement n'est pas encore construit).
- Les parts de profils et de consentements sont fixées dans le code (`server/src/simulator/profiles.ts`), pas mesurées sur de vrais villageois.
- Les recherches sont tirées d'une liste fixe de 15 termes.
- Les sessions simulées comptent dans la charge du service de recommandation : à lancer avec `--delay` pour ne pas le saturer pendant une démonstration.
