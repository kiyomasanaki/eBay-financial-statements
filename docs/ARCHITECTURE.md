# Architecture

Technical documentation for changing the extension. To install and use it, see the [README](../README.md).

JavaScript with no dependency and no compile step, Manifest V3, one code base for Chrome and Firefox.

## What is where

| Path | Role |
|---|---|
| [`src/config.js`](../src/config.js) | Pacing settings: pauses, timeouts, number of attempts |
| [`src/core.js`](../src/core.js) | Pure functions: eBay response parsing, list checks, selection, months, file names |
| [`src/content.js`](../src/content.js) | Engine running in the eBay page: requests, main flow, report. Adds nothing to the page |
| [`src/background.js`](../src/background.js) | Icon click, saving files to disk, protection of the working tab |
| [`src/panel/`](../src/panel) | Side panel: HTML, CSS, scripts and font. `theme.js` picks light or dark |
| [`manifest.base.json`](../manifest.base.json) | Shared manifest, and version number |
| [`scripts/build.py`](../scripts/build.py) | Adds browser-specific keys, creates `dist/` and the archives |
| [`tests/core.test.js`](../tests/core.test.js) | Unit tests for `core.js` |
| [`tests/e2e.py`](../tests/e2e.py) | Full runs in Chromium on a fake eBay page |
| `extensions/chrome`, `extensions/firefox` | Ready-to-load copies, identical to the output of `build.py` |

Edit `src/`, `icons/` or `manifest.base.json`, never `extensions/` directly. `build.py` only writes to `dist/`: `extensions/` must be updated by hand.

## Overview

```
Side panel            eBay page (content script)             Background
panel.js  <--port-->  config.js, core.js, content.js  -->    background.js -> downloads API
                        |                                      |
                        +-- fetch, browser session             +-- storage.session: working tab
                        +-- storage.local: saved statements
```

Load order matters: `config.js` defines `RFE_CONFIG`, `core.js` defines `RFE_CORE`, and `content.js` reads both. The panel loads `core.js` too.

Chrome uses `side_panel`, Firefox `sidebar_action`: `build.py` adds the right keys. In `background.js`, the panel must be opened before any `await`, or the browser refuses.

## Messages

The panel connects to the eBay tab of its own window with `tabs.connect`.

| From, to | Messages |
|---|---|
| Panel to page | `list`, `start` with `items: [{ id, type }]`, `stop` |
| Page to panel | `state` (the whole state, after each change), `busy` (another tab holds the lock) |
| Page to background | `save`, `job-begin`, `job-end`, `hello` (page just loaded) |
| Background to page | `ping`, answered with `{ running }` |
| Panel to background | `show-page` |

The state lives in the page. Closing the panel stops nothing, and a new panel receives the current state.

## Download flow

1. `list()` reads every page of the list. `addPage()` and `listAll()` give either the complete list or an error, never a shortened list. The next position is the current one plus the rows received: the `offset` eBay announces before the last page is the total, and following it skips statements. A statement without an identifier stays in the list, marked "Not offered", with a message.
2. The panel ticks statements with `selection()`, then the user adjusts.
3. `start()` takes the lock, then `run()` creates one task per selected file. A list older than 5 minutes is read again first.
4. Statements that are ready are downloaded one by one.
5. `prepareAndDownload()` handles the others: at most `prepareWindow` pending requests, list read again every `pollMs`, download as soon as a statement is ready.
6. `report.txt` is written, even after a stop. It covers this run only. It is not written if the eBay tab is lost.

### One job at a time

`start()` runs inside `navigator.locks.request('rfe-job', { ifAvailable: true })`. The lock is shared by all `www.ebay.fr` tabs and windows of the profile, and the browser releases it if the page goes away. The `done` list is read and written only while holding it.

### Working tab and interruptions

During a job, the tab has `autoDiscardable: false`. `background.js` keeps the original value in `storage.session` under `job:<tab id>` and restores it at the end, on Stop, on error, or when the tab is lost.

A job is lost when its tab is closed (`tabs.onRemoved`), reloaded (`hello` while a record is open), or left (`tabs.onUpdated`, then no answer to `ping`). `interrupted` is then set in `storage.session` for the panel to show.

If the extension itself is reloaded during a job, `storage.session` is cleared, so that tab keeps `autoDiscardable: false` until it is closed.

### States

State of a statement on eBay, computed by `parseRow()`:

| State | Meaning |
|---|---|
| `ready` | Can be downloaded now |
| `request` | Must be requested from eBay first (detailed statements only) |
| `pending` | Option present but unusable, usually being prepared |
| `absent` | Option not offered |

State of a task: `todo`, `waiting`, `active`, then `done`, `failed` or `late` (`prepareTimeoutMs` exceeded).

## eBay addresses used

Internal addresses, not documented by eBay, described here from the code. All are GET requests under `/mes/ajax/transaction-reports/`.

| Path | Parameters | Expected response |
|---|---|---|
| `get` | `limit`, `offset`, `q=statement` | JSON: `modules.reportDataRows` and `modules.paginationModel` |
| `request/get` | `params` given by eBay in the row | JSON, content ignored except `error` |
| `download` | `params` given by eBay in the row | PDF, checked by its `%PDF-` header |

If eBay changes its page, start with `parsePage()` and `parseRow()` in `core.js`. Month names are parsed in French because eBay.fr returns them in French.

### Error handling

| Response | Reaction |
|---|---|
| 401, redirect to `signin.*`, or `error: auth_required` | Full stop |
| Unreadable response where JSON is expected | Full stop |
| JSON without a statement list, or incomplete list | Visible error, with **Copy diagnostic** (status, page and field names, never values) |
| 403 | Full stop |
| 429 or 503 | Wait `busyMs`, then full stop if it happens again on the same request |
| Other HTTP or network error | `attempts` tries in total, then failure |
| Content that is not a PDF | This statement fails, the rest continues |

In the code, `HaltError` means "eBay blocks us, do not insist" and `StopError` means "the user clicked Stop". Any other error on a statement affects only that statement.

## Settings

In `src/config.js`. Values are slow on purpose, to go easy on eBay.

| Key | Value | Effect |
|---|---|---|
| `pageSize` | 30 | Statements per list page |
| `maxPages` | 20 | Reading limit, i.e. 600 statements |
| `pauseMs` | 1.5 s | Pause between two requests |
| `pollMs` | 15 s | Check interval during preparation |
| `prepareTimeoutMs` | 15 min | Maximum wait per statement |
| `prepareWindow` | 5 | Statements requested at the same time |
| `retryMs` | 5 s | Wait before a new try |
| `busyMs` | 60 s | Wait when eBay is busy |
| `attempts` | 3 | Tries per request |

## Saving and data

- `content.js` sends `{ type: 'save', path, b64, mime }` to `background.js`, which answers `{ ok: true }` or `{ ok: false, error }`.
- `SAFE_PATH` restricts writes to `ebay-statements/`. Any new folder or file type must be added there.
- A file with the same name is overwritten.
- Chrome uses a `data:` URL, Firefox a `blob:` URL (reasons in `toUrl()`).
- `storage.local` holds a single key, `done`: a list of `<statement id>|summary` or `|full`.
- The panel's `localStorage` holds `theme`, only when the user picked the theme the system does not use.
- Permissions: `downloads`, `storage`, `sidePanel` (Chrome), and access to `https://www.ebay.fr/*` to find the statements tab. The script only runs on `https://www.ebay.fr/mes/transaction-reports*`.

## Tests

`node --test tests/core.test.js` only needs Node.

`tests/e2e.py` needs Playwright for Python with Chromium, and an up-to-date `dist/`:

```
pip install playwright
playwright install chromium
python3 scripts/build.py
python3 tests/e2e.py [screenshot_folder]
```

It simulates 61 months of statements, with shortened delays, and blocks all real network access. It covers full and partial downloads, eBay errors, unreadable or incomplete lists, two tabs starting together, lost tabs, and `autoDiscardable`. With a folder, it also takes screenshots in both themes.

Playwright cannot click the extension icon, so the panel is opened as a tab. Check the icon click, and Firefox, by hand.

## Known issues

- **Two statements for the same month**: the `_2` suffix depends on the order of the eBay list. If a statement later appears before another one for the same month, it takes its name and overwrites its file. The older one, marked as already downloaded, is not downloaded again.
- **Several eBay accounts**: file names do not include the account. Statements from a second account overwrite those of the first for the same months.

## Release

1. Change `version` in `manifest.base.json`.
2. Run `build.py`, then both test suites.
3. Copy `dist/chrome` and `dist/firefox` into `extensions/`.
4. Distribute the `dist/ebay-statements-<browser>-<version>.zip` archives.
