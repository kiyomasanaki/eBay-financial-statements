# Architecture

Documentation technique pour modifier l'extension. Pour l'installer et l'utiliser, voir le [README](../README.md).

JavaScript sans dépendance ni étape de compilation, Manifest V3, une seule base de code pour Chrome et Firefox.

## Où se trouve quoi

| Chemin | Rôle |
|---|---|
| [`src/config.js`](../src/config.js) | Réglages de rythme : pauses, délais, nombre d'essais |
| [`src/core.js`](../src/core.js) | Fonctions pures : lecture des réponses eBay, mois, noms de fichiers |
| [`src/content.js`](../src/content.js) | Requêtes vers eBay, déroulé complet, rapport, panneau affiché dans la page |
| [`src/background.js`](../src/background.js) | Clic sur l'icône, enregistrement des fichiers sur le disque |
| [`manifest.base.json`](../manifest.base.json) | Manifeste commun, et numéro de version |
| [`scripts/build.py`](../scripts/build.py) | Ajoute les clés propres à chaque navigateur, crée `dist/` et les archives |
| [`tests/core.test.js`](../tests/core.test.js) | Tests unitaires de `core.js` |
| [`tests/e2e.py`](../tests/e2e.py) | Parcours complet dans Chromium sur une fausse page eBay |
| `extensions/chrome`, `extensions/firefox` | Copies prêtes à charger, identiques à la sortie de `build.py` |

Modifier `src/`, `icons/` ou `manifest.base.json`, jamais `extensions/` directement. `build.py` écrit dans `dist/` seulement : `extensions/` doit être mis à jour à la main.

## Vue d'ensemble

```
Page eBay (content script)                      Arrière-plan
config.js -> core.js -> content.js  --save-->   background.js -> API downloads
                          |
                          +-- fetch, session du navigateur --> www.ebay.fr
                          +-- storage.local : relevés déjà téléchargés
```

L'ordre de chargement compte : `config.js` définit `RFE_CONFIG`, `core.js` définit `RFE_CORE`, et `content.js` lit les deux.

## Déroulé d'un téléchargement

La fonction `run()` de `content.js` enchaîne :

1. `listAll()` lit toutes les pages de la liste et attribue un nom à chaque relevé.
2. Une tâche est créée par relevé et par type choisi. Les tâches déjà faites sont ignorées si la case est cochée.
3. Les relevés prêts sont téléchargés un par un.
4. `prepareAndDownload()` traite les autres : au plus `prepareWindow` demandes en attente, relecture de la liste toutes les `pollMs`, téléchargement dès qu'un relevé est prêt.
5. `rapport.txt` est écrit, même après un arrêt, si au moins une tâche existait.

### États

État d'un relevé chez eBay, calculé par `parseRow()` :

| État | Sens |
|---|---|
| `ready` | Téléchargeable maintenant |
| `request` | À demander à eBay d'abord (relevés détaillés seulement) |
| `pending` | Option présente mais inutilisable, en général en préparation |
| `absent` | Option non proposée |

État d'une tâche : `todo`, `waiting`, puis `done`, `skipped`, `failed` ou `late` (délai `prepareTimeoutMs` dépassé).

## Adresses eBay utilisées

Adresses internes, non documentées par eBay, déduites ici du code. Toutes sont des requêtes GET sous `/mes/ajax/transaction-reports/`.

| Chemin | Paramètres | Réponse attendue |
|---|---|---|
| `get` | `limit`, `offset`, `q=statement` | JSON : `modules.reportDataRows` et `modules.paginationModel` |
| `request/get` | `params` fournis par eBay dans la ligne | JSON, contenu ignoré sauf `error` |
| `download` | `params` fournis par eBay dans la ligne | PDF, vérifié par son en-tête `%PDF-` |

Si eBay change sa page, commencer par `parsePage()` et `parseRow()` dans `core.js`.

### Réaction aux erreurs

| Réponse | Réaction |
|---|---|
| 401, redirection vers `signin.*`, ou `error: auth_required` | Arrêt complet |
| JSON attendu mais illisible | Arrêt complet |
| 403 | Arrêt complet |
| 429 ou 503 | Attente de `busyMs`, puis arrêt complet si cela se répète sur la même requête |
| Autre erreur HTTP ou réseau | `attempts` essais au total, puis échec |
| Contenu autre qu'un PDF | Échec de ce relevé, le reste continue |

Dans le code, `HaltError` signifie « eBay bloque, on n'insiste pas » et `StopError` « l'utilisateur a cliqué sur Arrêter ». Toute autre erreur survenant sur un relevé ne touche que lui.

## Réglages

Dans `src/config.js`. Les valeurs sont lentes exprès, pour ménager eBay.

| Clé | Valeur | Effet |
|---|---|---|
| `pageSize` | 30 | Relevés par page de liste |
| `maxPages` | 20 | Limite de lecture, soit 600 relevés |
| `pauseMs` | 1,5 s | Pause entre deux requêtes |
| `pollMs` | 15 s | Intervalle de vérification pendant la préparation |
| `prepareTimeoutMs` | 15 min | Attente maximale par relevé |
| `prepareWindow` | 5 | Relevés demandés en même temps |
| `retryMs` | 5 s | Attente avant un nouvel essai |
| `busyMs` | 60 s | Attente quand eBay est occupé |
| `attempts` | 3 | Essais par requête |

## Enregistrement et données

- `content.js` envoie `{ type: 'save', path, b64, mime }` à `background.js`, qui répond `{ ok: true }` ou `{ ok: false, error }`.
- `SAFE_PATH` limite l'écriture à `releves-ebay/`. Tout nouveau dossier ou type de fichier doit y être ajouté.
- Un fichier de même nom est écrasé.
- Chrome passe par une URL `data:`, Firefox par une URL `blob:` (raisons dans `toUrl()`).
- `storage.local` ne contient qu'une clé, `done` : une liste de `<identifiant du relevé>|summary` ou `|full`.
- Permissions : `downloads` et `storage`. Le script ne s'exécute que sur `https://www.ebay.fr/mes/transaction-reports*`.

## Tests

`node --test tests/core.test.js` n'a besoin que de Node.

`tests/e2e.py` demande Playwright pour Python avec Chromium, et un `dist/` à jour :

```
pip install playwright
playwright install chromium
python3 scripts/build.py
python3 tests/e2e.py [dossier_captures]
```

Il simule 61 mois de relevés, avec des délais raccourcis, selon quatre scénarios : `ok`, `late`, `auth` et `blocked`. Seul `ok` vérifie précisément le résultat. Les trois autres exigent un `rapport.txt`, mais leur contenu est seulement affiché et doit être relu. Firefox n'est pas testé automatiquement.

## Points d'attention

- **Deux relevés pour un même mois** : le suffixe `_2` dépend de l'ordre de la liste eBay. Si un relevé apparaît plus tard avant un autre du même mois, il prend son nom et écrase son fichier. L'ancien, noté comme déjà téléchargé, n'est pas repris.
- **Plusieurs comptes eBay** : les noms de fichiers ne contiennent pas le compte. Les relevés d'un second compte écrasent ceux du premier pour les mêmes mois.
- **« 12 derniers mois »** : l'option garde les 12 premières lignes de la liste, pas 12 mois calculés.

## Publier une version

1. Changer `version` dans `manifest.base.json`.
2. Lancer `build.py`, puis les deux séries de tests.
3. Recopier `dist/chrome` et `dist/firefox` dans `extensions/`.
4. Distribuer les archives `dist/releves-ebay-<navigateur>-<version>.zip`.
