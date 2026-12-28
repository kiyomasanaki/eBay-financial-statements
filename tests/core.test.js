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
  const r = c.assignNames([{ month: '2025-01' }, { month: '2025-01' }, { month: null }]);
  assert.deepEqual(r.map((x) => x.stem), ['2025-01', '2025-01_2', 'unknown-month']);
  assert.equal(c.pathFor(r[0], 'full'), 'ebay-statements/detailed/2025-01_ebay-statement_detailed.pdf');
});
test('PDF detection', () => {
  assert.ok(c.isPdf(new TextEncoder().encode('%PDF-1.4')));
  assert.ok(!c.isPdf(new TextEncoder().encode('<html>')));
});
