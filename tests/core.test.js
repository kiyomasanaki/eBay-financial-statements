const test = require('node:test'), assert = require('node:assert');
const c = require('../src/core.js');
test('tous les mois français', () => {
  ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'].forEach((m, i) => {
    const k = `2025-${String(i + 1).padStart(2, '0')}`;
    assert.equal(c.toMonth(`01 ${m} 2025 - 28 ${m} 2025`), k);
    assert.equal(c.toMonth(`Relevé du ${m} 2025`), k);
  });
  assert.equal(c.toMonth('???'), null);
});
test('doublons de mois et chemins', () => {
  const r = c.assignNames([{ month: '2025-01' }, { month: '2025-01' }, { month: null }]);
  assert.deepEqual(r.map((x) => x.stem), ['2025-01', '2025-01_2', 'mois-inconnu']);
  assert.equal(c.pathFor(r[0], 'full'), 'releves-ebay/detaille/2025-01_releve-ebay_detaille.pdf');
});
test('PDF reconnu', () => {
  assert.ok(c.isPdf(new TextEncoder().encode('%PDF-1.4')));
  assert.ok(!c.isPdf(new TextEncoder().encode('<html>')));
});
