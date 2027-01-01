<div align="center">

<img src="icons/128.png" width="88" alt="">

# Financial Statements for eBay

Download all your eBay.fr financial statements as PDFs, in one click.

![Chrome 116+](https://img.shields.io/badge/Chrome-116%2B-007bff)
![Firefox 140+](https://img.shields.io/badge/Firefox-140%2B-007bff)
![Manifest V3](https://img.shields.io/badge/Manifest-V3-007bff)
[![MIT License](https://img.shields.io/badge/License-MIT-007bff)](LICENSE)

</div>

## ✨ What it does

- **Side panel**: opens next to the eBay page and lists every statement by year and month, in light or dark. It follows your system, and a button switches it.
- **Pick exactly what you need**: everything, a period, a year, or single files. Summary and detailed PDFs, sorted by type and named by month.
- **Older statements included**: it asks eBay for those that are not ready, waits, then downloads them.
- **Resumes**: it skips statements you already downloaded.
- **Careful**: if eBay asks for a verification or refuses a request, it stops. If the list cannot be read in full, it says so.

```
Downloads/ebay-statements/
├── summary/2026-11_ebay-statement_summary_<id>.pdf
├── detailed/2026-11_ebay-statement_detailed_<id>.pdf
└── report.txt
```

## 🔒 Privacy

No password needed: the extension uses your open eBay session. It sends nothing to third parties, and the PDFs go straight from eBay to your computer.

## 📦 Install

Download the project (**Code > Download ZIP**) and unzip it.

**Chrome, Edge, Brave**

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked**.
3. Select the `extensions/chrome` folder.

**Firefox**

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on**.
3. Select the `extensions/firefox/manifest.json` file.

Firefox removes the extension on restart because it is not signed by Mozilla.

## 🚀 Use

1. Click the extension icon. The side panel opens and shows your eBay statements page. Sign in if eBay asks.
2. Tick the statements you want. The period (last full month, one year, all), the **Summary** and **Detailed** columns and the year boxes tick several at once.
3. Click **Download**, and keep the eBay tab open until the end. You can close the panel.

One download runs at a time. If the eBay tab is closed or reloaded, the panel says **Interrupted**: reopen the page to continue with what is left.

💡 Does the browser ask where to save each file? Turn that option off in its download settings.

💡 **Saved** means already downloaded by the extension. Deleted some PDFs and want them back? Tick them again, or uncheck **Skip those already downloaded**.

## ⚠️ Limits

- eBay.fr only. The extension relies on internal eBay addresses, which can change without notice.
- Statements of several eBay accounts go to the same folders. They never replace each other: each name ends with the eBay identifier of the statement.
- Downloading a statement again keeps the first PDF and adds `(1)` to the new one. `report.txt` only covers the last run.

## 🛠️ Develop

```bash
python3 scripts/build.py          # creates dist/
node --test tests/core.test.js    # unit tests
python3 tests/e2e.py              # full runs on a fake page (Playwright)
```

Internals, settings and releases: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

Independent project, neither affiliated with nor endorsed by eBay. Check eBay's terms of use before using it. [MIT](LICENSE) license. Font: Figtree, under the [SIL Open Font License](src/panel/fonts/OFL-figtree.txt).
