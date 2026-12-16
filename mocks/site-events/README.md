# Mock des événements du site (pour l'équipe AI)

Responsable : Younes. Lots d'exemples conformes à `CONTRACT.md` §4, pour développer le service de recommandation sans attendre le site.

| Fichier | Contenu |
| --- | --- |
| `batch-valid.json` | 25 événements valides (`simulated: true`) : consultations, recherches, paniers, suggestions affichées, cliquées, rejetées |
| `batch-invalid.json` | 8 événements volontairement invalides (type inconnu, date illisible, `session_id` absent, `product_id` du mauvais type) : le service doit les rejeter avec la raison |

Générer d'autres lots : `python -m simulator.simulate --sessions 10 --seed 1 --invalid-rate 0.2 --out events.jsonl` (voir `docs/SIMULATOR.md`).
