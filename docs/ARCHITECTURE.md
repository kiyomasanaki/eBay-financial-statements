# Architecture

Technical documentation for changing the extension. To install and use it, see the [README](../README.md).

JavaScript with no dependency and no compile step, Manifest V3, one code base for Chrome and Firefox.

## What is where

| Path | Role |
|---|---|
| [`src/config.js`](../src/config.js) | Pacing settings: pauses, timeouts, number of attempts |
| [`src/core.js`](../src/core.js) | Pure functions: eBay response parsing, months, file names |
| [`src/content.js`](../src/content.js) | Requests to eBay, main flow, report, panel shown in the page |
| [`src/background.js`](../src/background.js) | Icon click, saving files to disk |
| [`manifest.base.json`](../manifest.base.json) | Shared manifest, and version number |
| [`scripts/build.py`](../scripts/build.py) | Adds browser-specific keys, creates `dist/` and the archives |
| [`tests/core.test.js`](../tests/core.test.js) | Unit tests for `core.js` |
| [`tests/e2e.py`](../tests/e2e.py) | Full run in Chromium on a fake eBay page |
| `extensions/chrome`, `extensions/firefox` | Ready-to-load copies, identical to the output of `build.py` |

Edit `src/`, `icons/` or `manifest.base.json`, never `extensions/` directly. `build.py` only writes to `dist/`: `extensions/` must be updated by hand.

## Overview

```
eBay page (content script)                      Background
config.js -> core.js -> content.js  --save-->   background.js -> downloads API
                          |
                          +-- fetch, browser session --> www.ebay.fr
                          +-- storage.local: statements already downloaded
```

Load order matters: `config.js` defines `RFE_CONFIG`, `core.js` defines `RFE_CORE`, and `content.js` reads both.

## Download flow

`run()` in `content.js` does the following:

1. `listAll()` reads every page of the list and names each statement.
2. One task is created per statement and selected type. Tasks already done are skipped if the box is checked.
3. Statements that are ready are downloaded one by one.
4. `prepareAndDownload()` handles the others: at most `prepareWindow` pending requests, list read again every `pollMs`, download as soon as a statement is ready.
5. `report.txt` is written, even after a stop, if there was at least one task.

### States

State of a statement on eBay, computed by `parseRow()`:

| State | Meaning |
|---|---|
| `ready` | Can be downloaded now |
| `request` | Must be requested from eBay first (detailed statements only) |
| `pending` | Option present but unusable, usually being prepared |
| `absent` | Option not offered |

State of a task: `todo`, `waiting`, then `done`, `skipped`, `failed` or `late` (`prepareTimeoutMs` exceeded).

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
- Permissions: `downloads` and `storage`. The script only runs on `https://www.ebay.fr/mes/transaction-reports*`.

## Tests

`node --test tests/core.test.js` only needs Node.

`tests/e2e.py` needs Playwright for Python with Chromium, and an up-to-date `dist/`:

```
pip install playwright
playwright install chromium
python3 scripts/build.py
python3 tests/e2e.py [screenshot_folder]
```

It simulates 61 months of statements, with shortened delays, in four scenarios: `ok`, `late`, `auth` and `blocked`. Only `ok` checks the result precisely. The other three require a `report.txt`, but its content is only printed and must be reviewed. Firefox is not tested automatically.

## Known issues

- **Two statements for the same month**: the `_2` suffix depends on the order of the eBay list. If a statement later appears before another one for the same month, it takes its name and overwrites its file. The older one, marked as already downloaded, is not downloaded again.
- **Several eBay accounts**: file names do not include the account. Statements from a second account overwrite those of the first for the same months.

## Release

1. Change `version` in `manifest.base.json`.
2. Run `build.py`, then both test suites.
3. Copy `dist/chrome` and `dist/firefox` into `extensions/`.
4. Distribute the `dist/ebay-statements-<browser>-<version>.zip` archives.
