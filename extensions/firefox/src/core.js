// Pure functions: list parsing, dates, file names. Tested in tests/core.test.js.
(() => {
  // Month names on the eBay sites supported, short and long, lowercase, without accents or dots:
  // French, English, German, Italian, Spanish, Dutch, Polish (both forms). Only exact names count.
  const MONTHS = [
    'jan janv janvier january januar janner gen gennaio ene enero januari sty styczen stycznia',
    'feb fev fevr fevrier february februar febbraio febrero februari lut luty lutego',
    'mar mars march marz mrz marzo mrt maart marzec marca',
    'apr avr avril april aprile abr abril kwi kwiecien kwietnia',
    'may mai mag maggio mayo mei maj maja',
    'jun juin june juni giu giugno junio cze czerwiec czerwca',
    'jul juil juill juillet july juli lug luglio julio lip lipiec lipca',
    'aug aout august ago agosto augustus sie sierpien sierpnia',
    'sep sept septembre september set sett settembre septiembre setiembre wrz wrzesien wrzesnia',
    'oct octobre october okt oktober ott ottobre octubre paz pazdziernik pazdziernika',
    'nov novembre november noviembre lis listopad listopada',
    'dec decembre december dez dezember dic dicembre diciembre gru grudzien grudnia'
  ];
  const MONTH_OF = new Map(MONTHS.flatMap((names, i) => names.split(' ').map((name) => [name, i + 1])));
  const ROOT = 'ebay-statements';
  const TYPES = {
    summary: { folder: 'summary', suffix: 'summary' },
    full: { folder: 'detailed', suffix: 'detailed' }
  };

  const plain = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

  const yearMonth = (year, month) => (month >= 1 && month <= 12 ? `${year}-${String(month).padStart(2, '0')}` : null);

  // "01 nov. 2026 - 30 nov. 2026", "Nov 1 - 30, 2026", "1 de noviembre de 2026", "2026 Nov", "2026\u5e7411\u67081\u65e5" -> "2026-11"
  function toMonth(text) {
    const s = plain(text);
    for (const [, name, year] of s.matchAll(/(?<!\p{L})([a-z]{3,})[.,]?\s+(?:\d{1,2}(?:\s*[-\u2013]\s*\d{1,2})?,?\s+|del?\s+)?(\d{4})(?!\d)/gu)) {
      if (MONTH_OF.has(name)) return yearMonth(year, MONTH_OF.get(name));
    }
    for (const [, year, name] of s.matchAll(/(?<!\d)(\d{4})\s+([a-z]{3,})(?!\p{L})/gu)) {
      if (MONTH_OF.has(name)) return yearMonth(year, MONTH_OF.get(name));
    }
    const chinese = s.match(/(\d{4})\s*\u5e74\s*(\d{1,2})\s*\u6708/);
    return chinese ? yearMonth(chinese[1], Number(chinese[2])) : figuresToMonth(s);
  }

  // Dates in figures. 01/11/2026 is November or January depending on the country: only a day above 12,
  // usually the end of the period, tells which. Without one, null rather than a guess.
  function figuresToMonth(s) {
    const iso = s.match(/(?<!\d)(\d{4})([-/.])(\d{1,2})\2(\d{1,2})(?!\d)/);
    if (iso) return yearMonth(iso[1], Number(iso[3]));
    const dates = [...s.matchAll(/(?<!\d)(\d{1,2})([-/.])(\d{1,2})\2(\d{4})(?!\d)/g)].map((m) => [Number(m[1]), Number(m[3]), m[4]]);
    if (!dates.length || dates.some(([a, b]) => Math.max(a, b) > 31 || Math.min(a, b) < 1)) return null;
    const dayFirst = dates.some(([a]) => a > 12);
    const monthFirst = dates.some(([, b]) => b > 12);
    const [a, b, year] = dates[0];
    if (dayFirst && monthFirst) return null;
    if (dayFirst || a === b) return yearMonth(year, b);
    return monthFirst ? yearMonth(year, a) : null;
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

  // Adds one page to the list and returns the next offset, or null at the real end.
  // Anything that would silently shorten the list throws instead.
  function addPage(all, page, offset) {
    const before = all.size;
    page.rows.forEach((r, i) => {
      if (r.id) all.set(r.id, { ...r, offset });
      else all.set(`none-${offset + i}`, { ...r, id: `none-${offset + i}`, noId: true, offset, summary: { state: 'absent' }, full: { state: 'absent' } });
    });
    if (!page.next) {
      if (all.size && [...all.values()].every((r) => r.noId)) throw new Error('No statement has an identifier: eBay may have changed its page');
      return null;
    }
    if (all.size === before) throw new Error('The statement list is incomplete: eBay announced another page but it could not be followed');
    // Never follow the offset eBay announces: before the last page it gives the total (67), not the next position (60).
    return offset + page.rows.length;
  }

  // Field names only, never their values: safe to share.
  const diagnose = (data, where) => ({
    ...where,
    keys: Object.keys(data || {}),
    modules: Object.keys(data?.modules || {}),
    rowsIsArray: Array.isArray(data?.modules?.reportDataRows)
  });

  const key = (id, type) => `${id}|${type}`;

  function byYear(rows) {
    const years = new Map();
    for (const r of rows) {
      const y = r.month ? r.month.slice(0, 4) : '';
      if (!years.has(y)) years.set(y, []);
      years.get(y).push(r);
    }
    return [...years].map(([year, list]) => ({ year, rows: list })).sort((a, b) => b.year.localeCompare(a.year));
  }

  const monthKey = (year, index) => { const d = new Date(Date.UTC(year, index, 1)); return d.toISOString().slice(0, 7); };

  // Latest month of the list that is over: the current month may still change.
  function lastFullMonth(rows, now = new Date()) {
    const current = monthKey(now.getFullYear(), now.getMonth());
    return rows.map((r) => r.month).filter((m) => m && m < current).sort().pop() || null;
  }

  // 'month' is the last full month, 'year' the 12 months ending with it, anything else the whole list.
  function inPeriod(rows, period, now) {
    if (period !== 'month' && period !== 'year') return rows;
    const to = lastFullMonth(rows, now);
    if (!to) return [];
    const [y, m] = to.split('-').map(Number);
    const from = period === 'month' ? to : monthKey(y, m - 12);
    return rows.filter((r) => r.month && r.month >= from && r.month <= to);
  }

  // What the shortcuts (types, skip) tick among the given statements.
  function selection(rows, done, opts) {
    const keys = new Set();
    for (const r of rows) {
      for (const type of ['summary', 'full']) {
        if (opts[type] && r[type].state !== 'absent' && !(opts.onlyNew && done.has(key(r.id, type)))) keys.add(key(r.id, type));
      }
    }
    return keys;
  }

  function missingMonths(list) {
    const months = [...new Set(list.filter(Boolean))].sort();
    const gaps = [];
    for (let i = 1; i < months.length; i++) {
      let [y, m] = months[i - 1].split('-').map(Number);
      for (;;) {
        m++; if (m > 12) { m = 1; y++; }
        const k = `${y}-${String(m).padStart(2, '0')}`;
        if (k >= months[i]) break;
        gaps.push(k);
      }
    }
    return gaps;
  }

  // Name shown to the user; extra statements for the same month get _2, _3...
  function assignNames(rows) {
    const seen = {};
    return rows.map((r) => {
      const base = r.month || 'unknown-month';
      seen[base] = (seen[base] || 0) + 1;
      return { ...r, stem: seen[base] > 1 ? `${base}_${seen[base]}` : base };
    });
  }

  // The identifier keeps apart two accounts, or two statements of the same month.
  const pathFor = (row, type) => {
    const id = String(row.id).replace(/[^\w-]/g, '-').slice(-40);
    return `${ROOT}/${TYPES[type].folder}/${row.month || 'unknown-month'}_ebay-statement_${TYPES[type].suffix}_${id}.pdf`;
  };

  const query = (params) => Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join('&');

  const isPdf = (bytes) => bytes.length > 4 && String.fromCharCode(...bytes.slice(0, 5)) === '%PDF-';

  const api = { ROOT, toMonth, parseRow, parsePage, addPage, diagnose, key, byYear, lastFullMonth, inPeriod, selection, missingMonths, assignNames, pathFor, query, isPdf };
  globalThis.RFE_CORE = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
