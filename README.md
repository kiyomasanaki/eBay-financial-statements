<div align="center">

<img src="icons/128.png" width="88" alt="">

# Relevés financiers pour eBay

Télécharge tous tes relevés financiers eBay.fr en PDF, en un clic.

![Chrome 116+](https://img.shields.io/badge/Chrome-116%2B-0f6b57)
![Firefox 140+](https://img.shields.io/badge/Firefox-140%2B-0f6b57)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-0f6b57)
[![Licence MIT](https://img.shields.io/badge/Licence-MIT-0f6b57)](LICENSE)

</div>

## ✨ Ce que fait l'extension

- **Tout en une fois** : relevés récapitulatifs et détaillés, classés par type et nommés par mois.
- **Relevés anciens compris** : elle demande à eBay ceux qui ne sont pas prêts, attend, puis les télécharge.
- **Reprise** : elle ignore les relevés déjà téléchargés.
- **Prudente** : si eBay demande une vérification ou refuse une requête, elle s'arrête.

```
Téléchargements/releves-ebay/
├── recapitulatif/2026-11_releve-ebay_recapitulatif.pdf
├── detaille/2026-11_releve-ebay_detaille.pdf
└── rapport.txt
```

## 🔒 Vie privée

Aucun mot de passe demandé : l'extension utilise ta session eBay déjà ouverte. Elle n'envoie rien à des tiers, les PDF vont directement d'eBay à ton ordinateur.

## 📦 Installer

Télécharge le projet (**Code > Download ZIP**) et décompresse-le.

**Chrome, Edge, Brave**

1. Ouvre `chrome://extensions` et active le **Mode développeur**.
2. Clique sur **Charger l'extension non empaquetée**.
3. Choisis le dossier `extensions/chrome`.

**Firefox**

1. Ouvre `about:debugging#/runtime/this-firefox`.
2. Clique sur **Charger un module temporaire**.
3. Choisis le fichier `extensions/firefox/manifest.json`.

Firefox retire l'extension au redémarrage, car elle n'est pas signée par Mozilla.

## 🚀 Utiliser

1. Connecte-toi à eBay, puis clique sur l'icône de l'extension.
2. Choisis la période et les types de relevés, puis **Tout télécharger**.
3. Garde l'onglet ouvert jusqu'à la fin.

💡 Le navigateur demande où enregistrer chaque fichier ? Désactive cette option dans ses réglages de téléchargement.

💡 Tu as supprimé des PDF et tu veux les reprendre ? Décoche **Ignorer ceux déjà téléchargés**.

## ⚠️ Limites

- eBay.fr uniquement. L'extension utilise des adresses internes d'eBay, qui peuvent changer sans préavis.
- Un seul compte eBay par dossier : les relevés d'un second compte remplacent ceux du premier pour les mêmes mois.
- Si eBay ajoute un second relevé pour un mois déjà téléchargé, il peut remplacer le premier.

## 🛠️ Développer

```bash
python3 scripts/build.py          # crée dist/
node --test tests/core.test.js    # tests unitaires
python3 tests/e2e.py              # parcours complet sur une fausse page (Playwright)
```

Fonctionnement interne, réglages et publication : [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

Projet indépendant, ni affilié à eBay ni approuvé par eBay. Vérifie les conditions d'utilisation d'eBay avant de l'utiliser. Licence [MIT](LICENSE).
