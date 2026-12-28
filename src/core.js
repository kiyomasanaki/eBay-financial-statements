// Fonctions pures : lecture de la liste, dates, noms de fichiers. Testées dans tests/core.test.js.
(() => {
  const MONTHS = ['janv', 'fevr', 'mars', 'avr', 'mai', 'juin', 'juil', 'aout', 'sept', 'oct', 'nov', 'dec'];
  const ROOT = 'releves-ebay';
  const TYPES = {
    summary: { folder: 'recapitulatif', suffix: 'recapitulatif' },
    full: { folder: 'detaille', suffix: 'detaille' }
  };

  const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  // « 01 nov. 2026 - 30 nov. 2026 » ou « Relevé du nov. 2026 » -> « 2026-11 »
  function toMonth(text) {
    const re = /([a-z]{3,})\.?\s+(\d{4})/g;
    let m;
    while ((m = re.exec(plain(text)))) {
      const i = MONTHS.findIndex((x) => m[1].startsWith(x));
      if (i >= 0) return `${m[2]}-${String(i + 1).padStart(2, '0')}`;
    }
    return null;
  }

  const cellText = (cell) => (cell?.label?.textSpans || []).map((s) => s.text).join(' ');

  function parseRow(row) {
    const cell = (id) => row.find((c) => c.headerId === id);
    const month = toMonth(cellText(cell('dateRange'))) || toMonth(cellText(cell('documentName')));
    const options = (cell('options')?.dataItems || []).flatMap((d) => d.contextMenu?.menuOptions || []);
    const find = (id) => options.find((o) => o.fieldId === id || o.paramValue === id);
    const s = find('DOWNLOAD_SUMMARY_STATEMENT');
    const f = find('DOWNLOAD_FULL_STATEMENT');
    const id = s?.action?.params?.reportId || f?.action?.params?.reportId || null;
    const usable = (o, name) => !!o && !o.disabled && o.action?.name === name && !!o.action.params?.reportId;
    return {
      id,
      month,
      label: cellText(cell('documentName')),
      summary: { state: usable(s, 'DOWNLOAD_SUMMARY_STATEMENT') ? 'ready' : s ? 'pending' : 'absent', params: s?.action?.params },
      full: {
        state: usable(f, 'DOWNLOAD_FULL_STATEMENT') ? 'ready' : usable(f, 'REQUEST_FULL_STATEMENT') ? 'request' : f ? 'pending' : 'absent',
        params: f?.action?.params
      }
    };
  }

  function parsePage(data) {
    const m = data?.modules;
    if (!m || !Array.isArray(m.reportDataRows)) return null;
    return { rows: m.reportDataRows.map(parseRow), next: m.paginationModel?.next?.action?.params || null };
  }

  // Un nom stable par relevé ; deux relevés du même mois reçoivent _2, _3...
  function assignNames(rows) {
    const seen = {};
    return rows.map((r) => {
      const base = r.month || 'mois-inconnu';
      seen[base] = (seen[base] || 0) + 1;
      return { ...r, stem: seen[base] > 1 ? `${base}_${seen[base]}` : base };
    });
  }

  const pathFor = (row, type) => `${ROOT}/${TYPES[type].folder}/${row.stem}_releve-ebay_${TYPES[type].suffix}.pdf`;

  const query = (params) => Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

  const isPdf = (bytes) => bytes.length > 4 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';

  const api = { ROOT, toMonth, parseRow, parsePage, assignNames, pathFor, query, isPdf };
  globalThis.RFE_CORE = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
