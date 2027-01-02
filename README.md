<div align="center">

<img src=".github/readme/banner.webp" alt="Financial Statements for eBay: every statement, saved as PDF" width="100%">

<h3>All your eBay statements. One click. Sorted PDFs.</h3>

A browser extension that downloads your **eBay financial statements** and names them by month.<br />No password to type. Nothing sent to third parties.

<a href="https://github.com/kiyomasanaki/eBay-financial-statements/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/kiyomasanaki/eBay-financial-statements?style=for-the-badge&label=release&color=007bff"></a> <img alt="telemetry: none" src="https://img.shields.io/badge/telemetry-none-00bc7d?style=for-the-badge"> <a href="LICENSE"><img alt="license: MIT" src="https://img.shields.io/badge/license-MIT-ff8a73?style=for-the-badge"></a>

<a href="https://github.com/kiyomasanaki/eBay-financial-statements/releases/latest"><img alt="Download the extension" height="40" src="https://img.shields.io/badge/%E2%AC%87%20Download%20for%20Chrome%20or%20Firefox-007bff?style=for-the-badge"></a> <a href="#install"><img alt="How to install" height="40" src="https://img.shields.io/badge/How%20to%20install-0b2f5e?style=for-the-badge"></a>

<br />

<img src=".github/readme/demo.webp" alt="The side panel: statements ticked by month, a download in progress, and the dark theme" width="1000">

<sub>The real panel, filled with sample data.</sub>

<br />

<a href="#features">✨ Features</a> &nbsp;·&nbsp; <a href="#install">📦 Install</a> &nbsp;·&nbsp; <a href="#use">🚀 Use</a> &nbsp;·&nbsp; <a href="#faq">💬 FAQ</a> &nbsp;·&nbsp; <a href="#code">🛠️ Code</a>

</div>

---

<a id="features"></a>

## ✨ What it does

<table>
<tr>
<td width="33%" valign="top">

### 🗂️ Side panel
Opens next to the eBay page and lists every statement by year and month.

</td>
<td width="33%" valign="top">

### ✅ Your selection
The last full month, one year, everything, or single files. Summary, detailed, or both.

</td>
<td width="33%" valign="top">

### ⏳ Older statements
It asks eBay for those that are not ready, waits, then downloads them.

</td>
</tr>
<tr>
<td valign="top">

### ↩️ Resumes
It skips what you already downloaded and continues after an interruption.

</td>
<td valign="top">

### 🛑 Careful
It stops if eBay asks for a verification or refuses a request, and tells you if the list is incomplete.

</td>
<td valign="top">

### 🌗 Light and dark
It follows your system. A button switches the theme.

</td>
</tr>
</table>

Your files, sorted by type and named by month:

```text
Downloads/ebay-statements/
├── summary/2026-11_ebay-statement_summary_<id>.pdf
├── detailed/2026-11_ebay-statement_detailed_<id>.pdf
└── report.txt
```

> [!NOTE]
> **Privacy.** The extension uses your open eBay session, so it never asks for your password. The PDFs go straight from eBay to your computer.

---

<a id="install"></a>

## 📦 Install

Get the archive for your browser from the [latest release](https://github.com/kiyomasanaki/eBay-financial-statements/releases/latest) and unzip it into a folder you will keep.

### Chrome, Edge, Brave (116 or later)

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Load unpacked**.
3. Select the unzipped folder.

### Firefox (140 or later)

1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on**.
3. Select `manifest.json` in the unzipped folder.

> [!WARNING]
> Firefox removes the extension on restart because it is not signed by Mozilla.

---

<a id="use"></a>

## 🚀 Use

1. **Open**: click the extension icon. The panel shows your statements. Sign in if eBay asks.
2. **Pick**: choose a period, or tick columns, years and single files.
3. **Download**: click the button and keep the eBay tab open until the end. You can close the panel.

> [!TIP]
> Does the browser ask where to save each file? Turn that option off in its download settings.

---

<a id="faq"></a>

## 💬 FAQ

<details>
<summary><b>Which eBay sites does it support?</b></summary>
<br>

The 20 sites that have a statements page: Australia, Austria, Belgium (French and Dutch), Canada (English and French), France, Germany, Hong Kong, India, Ireland, Italy, Malaysia, Netherlands, Poland, Singapore, Spain, Switzerland, United Kingdom and United States.

Only eBay.fr has been tried with a real account so far. If a month shows as "Unknown date" on your site, the PDF can still be downloaded: please [open an issue](https://github.com/kiyomasanaki/eBay-financial-statements/issues) with the date as eBay writes it.

The extension relies on internal eBay addresses, which can change without notice.

</details>

<details>
<summary><b>Which site opens when I click the icon?</b></summary>
<br>

The eBay site of the current tab. From any other page, the statements page already open, or else the eBay site you used last.

</details>

<details>
<summary><b>The panel says "Interrupted". What now?</b></summary>
<br>

The eBay tab was closed or reloaded. Reopen the page and download again: it continues with what is left.

</details>

<details>
<summary><b>How do I download a "Saved" statement again?</b></summary>
<br>

**Saved** means the extension already downloaded it, even if you deleted the file since. Tick it again, or uncheck **Skip those already downloaded**. If the first PDF is still there, it is kept and the new one gets `(1)` in its name.

</details>

<details>
<summary><b>Can I use several eBay accounts?</b></summary>
<br>

Yes. Their statements go to the same folders but never replace each other: each name ends with the eBay identifier of the statement. `report.txt` only covers the last run.

</details>

<details>
<summary><b>Can I run two downloads at once?</b></summary>
<br>

No, one at a time, even with several eBay tabs or several eBay sites open.

</details>

---

<a id="code"></a>

## 🛠️ Under the hood

Plain HTML, CSS and JavaScript, with no runtime dependency.

```bash
python3 scripts/build.py          # creates dist/
node --test tests/core.test.js    # unit tests
python3 tests/e2e.py              # full runs on a fake page (Playwright)
```

Internals, settings and releases: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

Found a bug or have an idea? [Open an issue](https://github.com/kiyomasanaki/eBay-financial-statements/issues).

---

<p align="center">
  <img src="icons/128.png" alt="" width="56"><br>
  <sub>Independent project, neither affiliated with nor endorsed by eBay. Check eBay's terms of use before using it.<br>
  <a href="LICENSE">MIT license</a> · Figtree font under the <a href="src/panel/fonts/OFL-figtree.txt">SIL Open Font License</a></sub>
</p>
