// Engine: talks to eBay with the session of the page, driven by the side panel. Adds nothing to the page.
(() => {
  if (window.__rfeLoaded) return;
  window.__rfeLoaded = true;
  const api = globalThis.browser ?? globalThis.chrome;
  const cfg = globalThis.RFE_CONFIG;
  const core = globalThis.RFE_CORE;
  const BASE = `${location.origin}/mes/ajax/transaction-reports`;
  const LOCK = 'rfe-job';                 // shared by every tab and window of this eBay site; the background covers the other sites
  const LIST_FRESH_MS = 5 * 60 * 1000;    // older lists are read again before a download

  class StopError extends Error {}      // the user clicked Stop
  class HaltError extends Error {}      // eBay blocks us or asks for a sign-in: do not insist

  // ---------- State, mirrored in every connected panel ----------
  const ports = new Set();
  const state = { phase: 'idle', rows: [], tasks: {}, note: '', wait: null, result: null, diagnostic: null };
  let rows = [];
  let listedAt = 0;
  let gone = false;                       // the page is being left

  const view = () => ({
    ...state,
    rows: rows.map((r) => ({ id: r.id, month: r.month, stem: r.stem, label: r.label, noId: !!r.noId, summary: { state: r.summary.state }, full: { state: r.full.state } }))
  });
  const emit = (change) => {
    Object.assign(state, change);
    for (const p of ports) p.postMessage({ type: 'state', state: view() });
  };
  const note = (text) => emit({ note: text, wait: null });
  const mark = (t, status, error) => {
    t.status = status;
    t.error = error;
    emit({ tasks: { ...state.tasks, [core.key(t.row.id, t.type)]: { status, error } } });
  };

  let abort = null;
  const sleep = (ms) => new Promise((ok, ko) => {
    const signal = abort?.signal;
    if (signal?.aborted) return ko(new StopError());
    const stop = () => { clearTimeout(t); ko(new StopError()); };
    const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

  // ---------- eBay access, using the session already open ----------
  const LOGIN = 'eBay is asking for a sign-in or a verification. Reload the page, download one statement by hand, then start again.';
  const REFUSED = 'eBay refused the request. Stopped as a precaution: try again later.';

  async function get(path, params, accept) {
    let busy = false;
    for (let n = 1; ; n++) {
      if (!api.runtime?.id) throw new HaltError('The extension was updated. Reload the eBay page.');
      let res;
      try {
        res = await fetch(`${BASE}/${path}?${core.query(params)}`, {
          credentials: 'include', headers: { Accept: accept }, signal: abort.signal
        });
      } catch (e) {
        if (abort.signal.aborted) throw new StopError();
        if (n >= cfg.attempts) throw new Error('Could not connect to eBay');
        await sleep(cfg.retryMs);
        continue;
      }
      if (res.status === 401 || /^signin\./.test(new URL(res.url).hostname)) throw new HaltError(LOGIN);
      if (res.status === 403) throw new HaltError(REFUSED);
      if (res.status === 429 || res.status === 503) {
        if (busy) throw new HaltError(REFUSED);
        busy = true;
        note('eBay is busy, waiting one minute...');
        await sleep(cfg.busyMs);
        continue;
      }
      if (res.ok) return res;
      if (n >= cfg.attempts) throw new Error(`eBay answered ${res.status}`);
      await sleep(cfg.retryMs);
    }
  }

  async function getJson(path, params) {
    const res = await get(path, params, 'application/json, text/plain, */*');
    let data;
    try { data = await res.json(); } catch { throw new HaltError(LOGIN); }
    if (data?.error === 'auth_required') throw new HaltError(LOGIN);
    return { data, status: res.status };
  }

  async function getPage(offset, number) {
    const { data, status } = await getJson('get', { limit: cfg.pageSize, offset, q: 'statement' });
    const page = core.parsePage(data);
    const diagnostic = core.diagnose(data, { status, page: number, offset });
    if (page) return { page, diagnostic };
    throw Object.assign(new Error(`Could not read page ${number} of the statement list: eBay may have changed its page`), { diagnostic });
  }

  // Either the complete list or an error, never a shortened list.
  async function listAll() {
    const all = new Map();
    let diagnostic = null;
    try {
      for (let p = 1, offset = 0; offset !== null; p++) {
        if (p > cfg.maxPages) throw new Error(`The statement list is incomplete: eBay has more than ${cfg.maxPages} pages`);
        if (p > 1) await sleep(cfg.pauseMs);
        note(`Reading the list, page ${p}...`);
        const read = await getPage(offset, p);
        diagnostic = read.diagnostic;
        offset = core.addPage(all, read.page, offset);
      }
    } catch (e) {
      if (!(e instanceof StopError) && !(e instanceof HaltError)) e.diagnostic ??= diagnostic;
      throw e;
    }
    rows = core.assignNames([...all.values()]);
    listedAt = Date.now();
  }

  const toB64 = (blob) => new Promise((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => ko(new Error('Could not read the file'));
    r.readAsDataURL(blob);
  });

  async function save(path, blob, mime) {
    const answer = await api.runtime.sendMessage({ type: 'save', path, b64: await toB64(blob), mime });
    if (!answer?.ok) throw new Error(answer?.error || 'Could not save the file');
  }

  async function fetchPdf(params) {
    const res = await get('download', params, 'application/pdf');
    const buf = await res.arrayBuffer();
    if (core.isPdf(new Uint8Array(buf))) return new Blob([buf], { type: 'application/pdf' });
    let data = null;
    try { data = JSON.parse(new TextDecoder().decode(buf)); } catch { /* neither PDF nor JSON */ }
    if (data?.error === 'auth_required') throw new HaltError(LOGIN);
    throw new Error('eBay did not return a real PDF');
  }

  // ---------- Local memory: which statements were already saved ----------
  // Read and written only while holding the lock, so two tabs never overwrite each other.
  const loadDone = async () => new Set((await api.storage.local.get('done')).done || []);
  const saveDone = (set) => api.storage.local.set({ done: [...set] });

  // ---------- Main flow ----------
  const failure = (e) => ({ kind: 'error', text: e.message });

  async function list() {
    if (state.phase !== 'idle') return;
    abort = new AbortController();
    rows = [];
    emit({ phase: 'listing', tasks: {}, result: null, diagnostic: null });
    let result = null;
    let diagnostic = null;
    try {
      await listAll();
    } catch (e) {
      result = e instanceof StopError ? { kind: 'warn', text: 'Stopped. Refresh to read the list again.' } : failure(e);
      diagnostic = e.diagnostic || null;
    }
    emit({ phase: 'idle', note: '', wait: null, result, diagnostic });
  }

  async function start(items, port) {
    if (state.phase !== 'idle' || !items.length) return;
    emit({ phase: 'running', result: null, diagnostic: null, tasks: {}, note: 'Starting...' });
    try {
      await navigator.locks.request(LOCK, { ifAvailable: true }, async (lock) => {
        const refuse = () => { emit({ phase: 'idle', note: '' }); port.postMessage({ type: 'busy' }); };
        if (!lock) return refuse();
        abort = new AbortController();
        const answer = await tell('job-begin');
        if (answer?.busy) return refuse();
        if (!answer?.ok) throw new Error('Could not start the download. Reload the eBay page, then start again.');
        let end = {};
        try {
          end = await run(items);
        } finally {
          // When the page is being left, the background notices it and reports the interruption.
          if (!gone) await tell('job-end');
          emit({ phase: 'idle', note: '', wait: null, ...end });
        }
      });
    } catch (e) {
      emit({ phase: 'idle', note: '', wait: null, result: failure(e) });
    }
  }

  async function run(items) {
    const tasks = [];
    let halted = null;
    let diagnostic = null;
    try {
      const done = await loadDone();
      if (Date.now() - listedAt > LIST_FRESH_MS) await listAll();
      const byId = new Map(rows.map((r) => [r.id, r]));
      for (const type of ['summary', 'full']) {
        for (const item of items.filter((x) => x.type === type)) {
          const row = byId.get(item.id);
          if (!row) throw new HaltError('The statement list has changed. Refresh it, then start again.');
          if (row[type].state !== 'absent') tasks.push({ row, type, status: 'todo', path: core.pathFor(row, type) });
        }
      }
      emit({ tasks: Object.fromEntries(tasks.map((t) => [core.key(t.row.id, t.type), { status: 'todo' }])) });

      const download = async (t) => {
        note(`Downloading ${t.row.stem} (${t.type === 'summary' ? 'summary' : 'detailed'})`);
        mark(t, 'active');
        try {
          await save(t.path, await fetchPdf(t.row[t.type].params), 'application/pdf');
          done.add(core.key(t.row.id, t.type));
          await saveDone(done);
          mark(t, 'done');
        } catch (e) {
          if (e instanceof StopError || e instanceof HaltError) { mark(t, 'todo'); throw e; }
          mark(t, 'failed', e.message);
        }
        await sleep(cfg.pauseMs);
      };

      for (const t of tasks) if (t.row[t.type].state === 'ready') await download(t);
      await prepareAndDownload(tasks.filter((t) => t.status === 'todo'), download);
    } catch (e) {
      halted = e instanceof StopError ? 'Stopped. Start again any time to pick up where you left off.' : e.message;
      diagnostic = e.diagnostic || null;
    }
    if (gone) return {};
    if (tasks.length) await save(`${core.ROOT}/report.txt`, new Blob(['\ufeff' + report(tasks, halted)]), 'text/plain').catch(() => {});
    return { result: summarize(tasks, halted), diagnostic };
  }

  function summarize(tasks, halted) {
    const count = (s) => tasks.filter((t) => t.status === s).length;
    const parts = [`${count('done')} saved`];
    if (count('late')) parts.push(`${count('late')} not ready yet`);
    if (count('failed')) parts.push(`${count('failed')} failed`);
    const clean = !halted && !count('late') && !count('failed');
    const lead = halted || (clean ? 'Finished.' : 'Finished, with some missing.');
    return { kind: clean ? 'ok' : 'warn', text: `${lead}${tasks.length ? ` ${parts.join(', ')}. Details in Downloads/ebay-statements/report.txt.` : ''}` };
  }

  // Requests statements in small groups, waits for eBay, downloads each one when ready.
  async function prepareAndDownload(queue, download) {
    const waiting = [];
    const begin = Date.now();
    while (queue.length || waiting.length) {
      while (queue.length && waiting.length < cfg.prepareWindow) {
        const t = queue.shift();
        const { state, params } = t.row[t.type];
        if (state === 'request') {
          note(`Requesting from eBay: ${t.row.stem}`);
          try {
            await getJson('request/get', params);
          } catch (e) {
            if (e instanceof StopError || e instanceof HaltError) throw e;
            mark(t, 'failed', e.message);
            continue;
          }
          await sleep(cfg.pauseMs);
        }
        t.since = Date.now();
        waiting.push(t);
        mark(t, 'waiting');
      }
      if (!waiting.length) break;
      emit({ note: '', wait: { count: waiting.length, left: queue.length, begin } });
      await sleep(cfg.pollMs);

      const fresh = new Map();
      for (const offset of new Set(waiting.map((t) => t.row.offset))) {
        try {
          (await getPage(offset, offset / cfg.pageSize + 1)).page.rows.forEach((r) => fresh.set(r.id, r));
        } catch (e) {
          if (e instanceof StopError || e instanceof HaltError) throw e;
        }
      }
      for (const t of [...waiting]) {
        const now = fresh.get(t.row.id)?.[t.type];
        if (now?.state === 'ready') {
          t.row[t.type] = now;
          waiting.splice(waiting.indexOf(t), 1);
          await download(t);
        } else if (Date.now() - t.since > cfg.prepareTimeoutMs) {
          waiting.splice(waiting.indexOf(t), 1);
          mark(t, 'late', 'not ready on eBay yet, start again later');
        }
      }
    }
  }

  function report(tasks, halted) {
    const label = { done: 'OK', failed: 'FAILED', late: 'NOT READY YET', todo: 'NOT PROCESSED', waiting: 'IN PREPARATION', active: 'NOT PROCESSED' };
    const lines = [...tasks].sort((a, b) => a.path.localeCompare(b.path))
      .map((t) => `${label[t.status].padEnd(16)} ${t.path.replace(`${core.ROOT}/`, '')}${t.error ? `  (${t.error})` : ''}`);
    const gaps = core.missingMonths(rows.map((r) => r.month));
    return [`eBay financial statements, report of ${new Date().toLocaleString('en-GB')}`,
      halted ? `Interrupted: ${halted}` : 'Finished',
      gaps.length ? `Months without a statement in the eBay list: ${gaps.join(', ')}` : 'No missing month in the eBay list', '', ...lines, ''].join('\r\n');
  }

  // ---------- Panel and background ----------
  const tell = async (type) => { try { return await api.runtime.sendMessage({ type }); } catch { return null; /* nobody is listening */ } };

  api.runtime.onConnect.addListener((port) => {
    if (port.name !== 'panel') return;
    ports.add(port);
    port.onDisconnect.addListener(() => ports.delete(port));
    port.onMessage.addListener((msg) => {
      if (msg.type === 'list') list();
      else if (msg.type === 'start') start(msg.items, port);
      else if (msg.type === 'stop' && state.phase !== 'idle') { note('Stopping...'); abort?.abort(); }
    });
    port.postMessage({ type: 'state', state: view() });
  });
  api.runtime.onMessage.addListener((msg, _sender, reply) => {
    if (msg?.type === 'ping') reply({ running: state.phase === 'running' && !gone });
    return false;
  });

  window.addEventListener('pagehide', () => { gone = true; abort?.abort(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) { gone = false; tell('hello'); } });
  tell('hello');
})();
