const test = require('node:test'), assert = require('node:assert');
const c = require('../src/core.js');
test('all French months shown by eBay.fr', () => {
  ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'].forEach((m, i) => {
    const k = `2025-${String(i + 1).padStart(2, '0')}`;
    assert.equal(c.toMonth(`01 ${m} 2025 - 28 ${m} 2025`), k);
    assert.equal(c.toMonth(`Relevé du ${m} 2025`), k);
  });
  assert.equal(c.toMonth('???'), null);
});
const LOCALES = ['fr-FR', 'fr-CA', 'fr-BE', 'en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IN', 'de-DE', 'de-AT', 'de-CH', 'it-IT', 'es-ES', 'nl-NL', 'nl-BE', 'pl-PL', 'zh-HK'];
const key2025 = (i) => `2025-${String(i + 1).padStart(2, '0')}`;
test('every month of every language, short and long, with and without a day', () => {
  for (const locale of LOCALES) for (const month of ['short', 'long']) for (const day of ['numeric', undefined]) for (let i = 0; i < 12; i++) {
    const f = new Intl.DateTimeFormat(locale, { day, month, year: 'numeric', timeZone: 'UTC' });
    const from = f.format(Date.UTC(2025, i, 1)), to = f.format(Date.UTC(2025, i, 28));
    assert.equal(c.toMonth(`${from} - ${to}`), key2025(i), `${locale}: ${from} - ${to}`);
  }
});
test('every order of day, month and year', () => {
  for (const text of ['01 nov. 2026 - 30 nov. 2026', '1. Nov. 2026', 'Nov 1, 2026 - Nov 30, 2026', 'Nov 1 - Nov 30, 2026', 'Nov 1 - 30, 2026', 'Nov 1 \u2013 30, 2026',
    '1 - 30 Nov 2026', '1 de noviembre de 2026', '2026 Nov', '2026 listopad', 'listopad 2026', '30 listopada 2026', 'NOVEMBER 2026', '2026\u5e7411\u67081\u65e5', 'Nov\u00a01,\u00a02026']) {
    assert.equal(c.toMonth(text), '2026-11', text);
  }
});
test('only exact month names count, never a word that starts like one', () => {
  for (const text of ['Abrechnung 2026', 'Settlement 2026', 'D\u00e9compte 2026', 'Lista 2026', 'Marketplace 2026', 'General 2026', '2026 Settlement', 'Novem 2026', '', null]) {
    assert.equal(c.toMonth(text), null, String(text));
  }
  assert.equal(c.toMonth('Settlement 2026, 1 Nov 2026'), '2026-11');
});
test('dates in figures: the day above 12 gives the order, otherwise no guess', () => {
  for (const text of ['2026-11-01', '2026/11/01 - 2026/11/30', '01/11/2026 - 30/11/2026', '11/01/2026 - 11/30/2026', '01.11.2026 - 30.11.2026', '1-11-2026 - 30-11-2026', '30-11-2026', '11/11/2026']) {
    assert.equal(c.toMonth(text), '2026-11', text);
  }
  for (const text of ['01/11/2026', '1-11-2026', '01.11.2026', '01/11/2026 - 05/11/2026', '30/11/2026 - 11/30/2026', '2026-13-01', '31/13/2026', '40/11/2026', '01/11/26']) {
    assert.equal(c.toMonth(text), null, text);
  }
});
test('duplicate months and paths', () => {
  const r = c.assignNames([{ id: 'a1', month: '2025-01' }, { id: 'b2', month: '2025-01' }, { id: 'x/y:' + 'z'.repeat(60), month: null }]);
  assert.deepEqual(r.map((x) => x.stem), ['2025-01', '2025-01_2', 'unknown-month']);
  assert.equal(c.pathFor(r[0], 'full'), 'ebay-statements/detailed/2025-01_ebay-statement_detailed_a1.pdf');
  // The name does not depend on the order of the list, and stays valid whatever the identifier.
  assert.equal(c.pathFor(r[1], 'full'), 'ebay-statements/detailed/2025-01_ebay-statement_detailed_b2.pdf');
  assert.match(c.pathFor(r[2], 'summary'), /^ebay-statements\/summary\/unknown-month_ebay-statement_summary_[\w-]{1,40}\.pdf$/);
});
test('PDF detection', () => {
  assert.ok(c.isPdf(new TextEncoder().encode('%PDF-1.4')));
  assert.ok(!c.isPdf(new TextEncoder().encode('<html>')));
});

const row = (id, month, summary = 'ready', full = 'request') => ({ id, month, stem: month, summary: { state: summary }, full: { state: full } });
const page = (rows, next = null) => ({ rows, next });

test('list pages: next offset, then end', () => {
  const all = new Map();
  assert.equal(c.addPage(all, page([row('a', '2025-02')], { offset: '1' }), 0), 1);
  assert.equal(c.addPage(all, page([row('b', '2025-01')]), 1), null);
  assert.deepEqual([...all.keys()], ['a', 'b']);
  assert.equal(all.get('b').offset, 1);
});
test('an announced next page without new statements is an error, not an end', () => {
  const all = new Map();
  c.addPage(all, page([row('a', '2025-02')], { offset: 30 }), 0);
  assert.throws(() => c.addPage(all, page([row('a', '2025-02')], { offset: 60 }), 30), /incomplete/);
  assert.throws(() => c.addPage(all, page([], { offset: 60 }), 30), /incomplete/);
});
test('eBay announces the total as last offset: no statement is skipped', () => {
  // Seen on a real account with 67 statements: the page at 30 announces 67, but the last 7 are at 60.
  const rows = Array.from({ length: 67 }, (_, i) => row(`id-${i}`, '2025-01'));
  const all = new Map(), asked = [];
  for (let o = 0; o !== null;) {
    asked.push(o);
    assert.ok(o < 67, `page at ${o} has no statement list`);
    o = c.addPage(all, page(rows.slice(o, o + 30), { 0: { offset: '30' }, 30: { offset: '67' } }[o]), o);
  }
  assert.deepEqual(asked, [0, 30, 60]);
  assert.equal(all.size, 67);
});
test('a statement without an identifier stays in the list, not downloadable', () => {
  const all = new Map();
  c.addPage(all, page([row('a', '2025-02'), row(null, '2025-01', 'pending', 'pending')]), 0);
  assert.equal(all.size, 2);
  const lost = [...all.values()][1];
  assert.deepEqual([lost.summary.state, lost.full.state, lost.noId], ['absent', 'absent', true]);
});
test('a list where no statement has an identifier is an error', () => {
  assert.throws(() => c.addPage(new Map(), page([row(null, '2025-01')]), 0), /identifier/);
});
test('unreadable page', () => {
  assert.equal(c.parsePage({ modules: { other: 1 } }), null);
  assert.equal(c.parsePage(null), null);
});
test('diagnostic holds field names only', () => {
  const d = c.diagnose({ modules: { banner: { text: 'private' } }, error: 'private' }, { status: 200, page: 2, offset: 30 });
  assert.deepEqual(d, { status: 200, page: 2, offset: 30, keys: ['modules', 'error'], modules: ['banner'], rowsIsArray: false });
  assert.ok(!JSON.stringify(d).includes('private'));
  assert.deepEqual(c.diagnose(null, { status: 200, page: 1, offset: 0 }).keys, []);
});
test('years, newest first, unknown months last', () => {
  const y = c.byYear([row('x', null), row('a', '2024-12'), row('b', '2025-01'), row('c', '2025-02')]);
  assert.deepEqual(y.map((g) => [g.year, g.rows.length]), [['2025', 2], ['2024', 1], ['', 1]]);
});
test('default selection: period, types, already saved, not offered', () => {
  const rows = [row('a', '2025-03'), row('b', '2025-02', 'absent'), row('c', '2025-01')];
  const all = { summary: true, full: true, onlyNew: true };
  assert.deepEqual([...c.selection(rows, new Set(['a|summary']), all)], ['a|full', 'b|full', 'c|summary', 'c|full']);
  assert.equal(c.selection(rows, new Set(['a|summary']), { ...all, onlyNew: false }).size, 5);
  assert.deepEqual([...c.selection(rows.slice(0, 1), new Set(), { ...all, full: false })], ['a|summary']);
});
test('periods: last full month, one year, all', () => {
  const now = new Date(2026, 1, 10); // February 2026 is not over
  const months = ['2026-02', '2026-01', '2026-01', '2025-12', '2025-02', '2025-01', null];
  const rows = months.map((m, i) => row(`id-${i}`, m));
  const ids = (p) => c.inPeriod(rows, p, now).map((r) => r.id);
  assert.equal(c.lastFullMonth(rows, now), '2026-01');
  assert.deepEqual(ids('month'), ['id-1', 'id-2']);               // both statements of that month
  assert.deepEqual(ids('year'), ['id-1', 'id-2', 'id-3', 'id-4']); // February 2025 to January 2026
  assert.equal(ids('all').length, 7);
  assert.equal(c.lastFullMonth(rows.slice(0, 1), now), null);
  assert.deepEqual(c.inPeriod(rows.slice(0, 1), 'month', now), []);
});
test('missing months across years', () => {
  assert.deepEqual(c.missingMonths(['2025-02', '2024-11', null, '2025-02']), ['2024-12', '2025-01']);
  assert.deepEqual(c.missingMonths([]), []);
});
test('manifest: the same 20 eBay sites for the permissions and the script', () => {
  const m = require('../manifest.base.json');
  const hosts = (list, path) => list.map((x) => { assert.ok(x.endsWith(path), x); return new URL(x).hostname; });
  const sites = hosts(m.host_permissions, '/*');
  assert.deepEqual(hosts(m.content_scripts[0].matches, '/mes/transaction-reports*'), sites);
  assert.equal(new Set(sites).size, 20);
  assert.ok(sites.every((h) => /^www\.(?:(?:befr|benl|cafr)\.)?ebay\.[a-z.]+$/.test(h)));
});
