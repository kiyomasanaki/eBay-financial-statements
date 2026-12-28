# Relevés financiers pour eBay

Extension Chrome et Firefox qui télécharge tous tes relevés financiers eBay.fr en PDF, en un clic.

```
Téléchargements/releves-ebay/
├── recapitulatif/2026-11_releve-ebay_recapitulatif.pdf ...
├── detaille/2026-11_releve-ebay_detaille.pdf ...
└── rapport.txt
```

- Aucun mot de passe : l'extension utilise la session eBay déjà ouverte.
- Aucune donnée envoyée ailleurs : tout reste dans le navigateur.
- eBay ne garde pas les anciens relevés détaillés prêts à télécharger. L'extension les demande par groupes de 5, attend, puis les télécharge.
- Si eBay demande une vérification ou refuse une requête, elle s'arrête.

## Installer

**Chrome, Edge, Brave** : décompresser l'archive `chrome`, ouvrir `chrome://extensions`, activer « Mode développeur », puis « Charger l'extension non empaquetée ».

**Firefox (140 ou plus)** : ouvrir `about:debugging#/runtime/this-firefox`, puis « Charger un module temporaire » et choisir l'archive `firefox`. Firefox la retire au redémarrage tant qu'elle n'est pas signée par Mozilla.

## Utiliser

1. Se connecter à eBay, puis cliquer sur l'icône de l'extension.
2. Choisir la période et les types de relevés, puis « Tout télécharger ».
3. Garder l'onglet ouvert jusqu'à la fin.

Si le navigateur demande où enregistrer chaque fichier, désactiver cette option dans ses réglages de téléchargement.

« Ignorer ceux déjà téléchargés » se base sur une liste gardée dans l'extension. Décocher la case pour reprendre des fichiers supprimés.

## Développer

```
python3 scripts/build.py          # crée dist/
node --test tests/core.test.js    # tests des dates et des noms
python3 tests/e2e.py              # parcours complet sur une fausse page (Playwright)
```

Fonctionnement interne, réglages et publication : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Limites

- eBay.fr uniquement. L'extension s'appuie sur des adresses internes d'eBay, qui peuvent changer sans préavis.
- Projet indépendant, ni affilié à eBay ni approuvé par eBay. Vérifie les conditions d'utilisation d'eBay avant de l'utiliser.

Licence MIT.
