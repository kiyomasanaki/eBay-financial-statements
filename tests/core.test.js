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
