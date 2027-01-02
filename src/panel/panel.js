// Side panel: shows the state of the eBay tab of this window and sends it orders.
(() => {
  const api = globalThis.browser ?? globalThis.chrome;
  const core = globalThis.RFE_CORE;
  const PAGE_MATCH = api.runtime.getManifest().content_scripts[0].matches;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const TYPES = ['summary', 'full'];
  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };

  let windowId = null;
  let port = null;
  let tabId = null;
  let state = null;           // last state received from the eBay tab
  let connected = false;
  let place = 'connecting';   // connecting, missing, reload
  let busy = false;
  let interrupted = false;
  let done = new Set();
  let picked = new Set();
  const types = { summary: true, full: true }; // columns wanted by the user, kept when the period changes
  let shape = '';             // rebuild the table only when the list itself changes
  let cells = new Map();
  let years = [];
  let clock = null;

  const running = () => connected && state?.phase === 'running';
  const send = (msg) => port?.postMessage(msg);
  const options = () => ({ ...types, onlyNew: $('skip').checked });

  // ---------- Connection to the eBay tab ----------
  async function findTab() {
    const tabs = await api.tabs.query({ windowId, url: PAGE_MATCH });
    return tabs.find((t) => t.id === tabId) || tabs.find((t) => t.active) || tabs[0] || null;
  }

  let attempt = 0;
  async function connect(retry = true) {
    const mine = ++attempt;
    const tab = await findTab();
    if (mine !== attempt || connected) return;
    tabId = tab?.id ?? null;
    if (!tab) { place = 'missing'; return render(); }
    const p = api.tabs.connect(tab.id, { name: 'panel' });
    port = p;
    p.onMessage.addListener((msg) => { if (port === p) receive(msg); });
    p.onDisconnect.addListener(() => {
      void api.runtime.lastError;
      if (port !== p) return;
      const wasOpen = connected;
      port = null;
      connected = false;
      place = 'connecting';
      render();
      if (wasOpen) connect();
      else if (retry) setTimeout(() => { if (!connected) connect(false); }, 1200);
      else place = tab.status === 'loading' ? 'connecting' : 'reload', render();
    });
  }

  // Shows the statements page the user switches to, unless a download is running in the current one.
  async function follow() {
    const [tab] = await api.tabs.query({ windowId, active: true, url: PAGE_MATCH });
    if (!tab || tab.id === tabId || running()) return;
    const old = port;
    port = null;
    connected = busy = false;
    state = null;
    shape = '';
    tabId = tab.id;
    place = 'connecting';
    old?.disconnect();
    render();
    connect();
  }

  function receive(msg) {
    if (msg.type === 'busy') { busy = true; return render(); }
    if (msg.type !== 'state') return;
    const before = state;
    const first = !connected;
    connected = true;
    state = msg.state;
    if (first && state.phase === 'idle' && !state.rows.length && !state.result) return send({ type: 'list' });
    const next = JSON.stringify(state.rows.map((r) => [r.id, r.month, r.stem]));
    if (state.rows.length && next !== shape) {
      shape = next;
      build();
      if (state.phase === 'running') picked = new Set(Object.keys(state.tasks));
      else pick();
    }
    for (const [k, t] of Object.entries(state.tasks)) {
      if (t.status !== 'done') continue;
      picked.delete(k);
      const was = before?.tasks[k]?.status;
      if (was && was !== 'done') flash(k);
    }
    render();
  }

  // ---------- Selection ----------
  const inPeriod = () => core.inPeriod(state.rows, document.querySelector('#period :checked').value);
  const available = (type, rows = state.rows) => rows.filter((r) => r[type].state !== 'absent').map((r) => core.key(r.id, type));
  const pick = () => { picked = core.selection(inPeriod(), done, options()); };

  // Ticks or clears a group, leaving out what the skip option excludes.
  function toggle(keys, on) {
    for (const k of keys) {
      if (!on) picked.delete(k);
      else if (!($('skip').checked && done.has(k))) picked.add(k);
    }
    render();
  }

  function toggleColumn(type, on) {
    types[type] = on;
    if (on) for (const k of core.selection(inPeriod(), done, { ...options(), summary: false, full: false, [type]: true })) picked.add(k);
    else for (const k of available(type)) picked.delete(k);
    render();
  }

  // ---------- List ----------
  // The first period button carries the name of the last full month.
  function namePeriod() {
    const last = core.lastFullMonth(state.rows);
    const input = $('last-month');
    input.parentElement.hidden = !last;
    if (!last) { if (input.checked) document.querySelector('#period [value=all]').checked = true; return; }
    const name = MONTHS[Number(last.slice(5)) - 1];
    input.nextElementSibling.textContent = name;
    input.setAttribute('aria-label', `${name} ${last.slice(0, 4)}`);
  }

  function build() {
    const table = document.querySelector('table');
    table.querySelectorAll('tbody').forEach((b) => b.remove());
    cells = new Map();
    namePeriod();
    years = core.byYear(state.rows).map(({ year, rows }, i) => {
      const name = year || 'Unknown date';
      const months = el('tbody', { className: 'months', id: `year-${i}`, hidden: i > 0 });
      const keys = [];
      for (const r of rows) {
        const extra = r.stem.match(/_(\d+)$/);
        const month = r.month ? MONTHS[Number(r.month.slice(5)) - 1] : r.label || 'Statement';
        const label = month + (extra ? ` (${extra[1]})` : '');
        const line = el('tr', {}, el('th', { scope: 'row', textContent: label }));
        for (const type of TYPES) {
          const k = core.key(r.id, type);
          const word = el('span', { className: 'state' });
          const box = el('input', { type: 'checkbox' });
          box.setAttribute('aria-label', `${label} ${year}, ${type === 'summary' ? 'summary' : 'detailed'}`);
          box.addEventListener('change', () => { box.checked ? picked.add(k) : picked.delete(k); render(); });
          const cell = el('label', { className: 'check' }, box, word);
          line.append(el('td', {}, cell));
          cells.set(k, { box, word, cell, row: r.id, type });
          keys.push(k);
        }
        months.append(line);
      }
      const box = el('input', { type: 'checkbox' });
      box.setAttribute('aria-label', `All statements of ${name}`);
      const total = el('span', { className: 'total' });
      const open = el('button', { type: 'button', className: 'toggle' }, el('b', { textContent: name }), total);
      open.setAttribute('aria-expanded', String(i === 0));
      open.setAttribute('aria-controls', months.id);
      open.addEventListener('click', () => {
        months.hidden = !months.hidden;
        open.setAttribute('aria-expanded', String(!months.hidden));
      });
      const head = el('th', { colSpan: 3 }, el('div', {}, box, open));
      table.append(el('tbody', { className: 'year' }, el('tr', {}, head)), months);
      const group = { keys, box, total };
      box.addEventListener('change', () => toggle(usable(group.keys), box.checked));
      return group;
    });
  }

  const byId = () => new Map(state.rows.map((r) => [r.id, r]));
  const usable = (keys) => { const rows = byId(); return keys.filter((k) => { const c = cells.get(k); return rows.get(c.row)[c.type].state !== 'absent'; }); };

  function word(k, rowState) {
    const task = state.tasks[k]?.status;
    if (task === 'active') return ['Saving', 'saved'];
    if (task === 'waiting' && running()) return ['Preparing', 'wait'];
    if (task === 'failed') return ['Failed', 'fail'];
    if (task === 'late') return ['Not ready yet', 'wait'];
    if (task === 'done' || done.has(k)) return ['Saved', 'saved'];
    if (rowState === 'absent') return ['Not offered', ''];
    if (rowState === 'pending') return ['Preparing', 'wait'];
    if (rowState === 'request') return ['On request', 'wait'];
    return ['', ''];
  }

  function flash(k) {
    const w = cells.get(k)?.word;
    if (!w) return;
    w.classList.remove('pop');
    void w.offsetWidth;
    w.classList.add('pop');
    setTimeout(() => w.classList.remove('pop'), 320); // a leftover class would replay when a folded year opens
  }

  // A group box is ticked when everything it would select is selected.
  function setGroup(box, keys, locked) {
    const target = keys.filter((k) => picked.has(k) || !($('skip').checked && done.has(k)));
    const on = target.filter((k) => picked.has(k)).length;
    box.checked = on > 0 && on === target.length;
    box.indeterminate = on > 0 && on < target.length;
    box.disabled = locked || !target.length;
  }

  function renderList() {
    const rows = byId();
    const locked = !connected || state.phase !== 'idle';
    for (const [k, c] of cells) {
      const s = rows.get(c.row)[c.type].state;
      const [text, kind] = word(k, s);
      c.box.hidden = s === 'absent';
      c.cell.classList.toggle('none', s === 'absent');
      c.box.checked = picked.has(k);
      c.box.disabled = locked;
      if (c.word.textContent !== text) c.word.textContent = text;
      c.word.dataset.kind = kind;
      if (state.tasks[k]?.error) c.word.title = state.tasks[k].error; else c.word.removeAttribute('title');
    }
    for (const y of years) {
      const keys = usable(y.keys);
      const n = keys.filter((k) => picked.has(k)).length;
      setGroup(y.box, keys, locked);
      y.total.textContent = n ? `${n} selected` : keys.length && keys.every((k) => done.has(k)) ? `${keys.length} saved` : `${keys.length} files`;
    }
    setGroup($('all-summary'), available('summary', inPeriod()), locked);
    setGroup($('all-full'), available('full', inPeriod()), locked);
    $('period').disabled = $('skip').disabled = locked;
    renderOverview();
  }

  // Every file eBay offers is counted once: saved, new and selected, or new and left out.
  function renderOverview() {
    const keys = TYPES.flatMap((type) => available(type));
    const saved = keys.filter((k) => done.has(k)).length;
    const fresh = keys.filter((k) => !done.has(k) && picked.has(k)).length;
    const share = (n) => (keys.length ? (n * 100) / keys.length : 0);
    $('percent').textContent = `${Math.floor(share(saved))}%`;
    $('n-saved').textContent = saved;
    $('n-picked').textContent = fresh;
    $('n-left').textContent = keys.length - saved - fresh;
    const arc = (id, n, from) => {
      $(id).style.visibility = n ? '' : 'hidden';   // a round cap would still draw a dot
      $(id).style.strokeDasharray = `${share(n)} 100`;
      $(id).style.strokeDashoffset = -from;
    };
    arc('arc-saved', saved, 0);
    arc('arc-picked', fresh, share(saved));
  }

  // ---------- Messages ----------
  function notice() {
    if (interrupted) return { kind: 'warn', text: 'Interrupted. The eBay tab was closed, reloaded or left during the download. Statements marked Saved are kept.', label: 'Reopen eBay page', act: reopen };
    if (busy) return { kind: 'warn', text: 'Already running in another tab. Nothing was started here.' };
    if (connected && state.result && state.phase === 'idle') {
      const copy = state.diagnostic && { label: 'Copy diagnostic', act: copyDiagnostic };
      return { ...state.result, ...copy };
    }
    if (connected && state.phase === 'idle' && state.rows.some((r) => r.noId)) {
      const n = state.rows.filter((r) => r.noId).length;
      return { kind: 'error', text: `${n} statement${n > 1 ? 's have' : ' has'} no download link from eBay and cannot be saved.` };
    }
    return null;
  }

  function empty() {
    if (connected) {
      if (state.phase === 'listing') return { text: state.note || 'Reading the list...' };
      if (state.result) return { text: 'The list is not available.', label: 'Try again', act: refresh };
      return { text: 'No financial statement found on this account.' };
    }
    if (place === 'missing') return { text: 'Open your eBay statements page to see the list. If eBay asks you to sign in, do it there: the list then loads here.', label: 'Open eBay page', act: reopen };
    if (place === 'reload') return { text: 'Reload the eBay page to connect it to this panel.', label: 'Reload eBay page', act: () => { place = 'connecting'; render(); api.tabs.reload(tabId); } };
    return { text: 'Connecting to eBay...' };
  }

  function show(box, m) {
    $(box).hidden = !m;
    if (!m) return;
    if (m.kind) $(box).dataset.kind = m.kind;
    if ($(`${box}-text`).textContent !== m.text) $(`${box}-text`).textContent = m.text;
    const b = $(`${box}-action`);
    b.hidden = !m.label;
    b.textContent = m.label || '';
    b.onclick = m.act || null;
  }

  function renderProgress() {
    clearInterval(clock);
    clock = null;
    $('progress').hidden = $('stop').hidden = !running();
    $('go').hidden = running();
    if (!running()) return;
    const all = Object.values(state.tasks);
    const n = all.filter((t) => t.status === 'done').length;
    $('count').textContent = `${n} / ${all.length}`;
    const bar = $('bar');
    bar.firstElementChild.style.width = `${all.length ? (n * 100) / all.length : 0}%`;
    bar.setAttribute('aria-valuemax', all.length);
    bar.setAttribute('aria-valuenow', n);
    const w = state.wait;
    if (!w) { $('step').textContent = state.note; return; }
    const draw = () => {
      const s = Math.max(0, Math.round((Date.now() - w.begin) / 1000));
      $('step').textContent = `eBay is preparing ${w.count} statement${w.count > 1 ? 's' : ''}${w.left ? `, ${w.left} more to request` : ''}. ${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
    };
    draw();
    clock = setInterval(draw, 1000);
  }

  function render() {
    // Without a connection the last list stays visible, so what was saved can still be checked.
    const listed = !!state?.rows.length && !(connected && state.phase === 'listing');
    show('notice', notice());
    show('empty', listed && connected ? null : interrupted && !connected ? null : empty());
    $('content').hidden = $('footer').hidden = !listed;
    $('refresh').disabled = !connected || state.phase !== 'idle';
    if (!listed) return;
    renderList();
    renderProgress();
    $('go').disabled = !connected || state.phase !== 'idle' || !picked.size;
    $('go').firstChild.textContent = picked.size ? `Download ${picked.size} statement${picked.size > 1 ? 's' : ''}` : 'Nothing selected';
  }

  // ---------- Actions ----------
  function refresh() { busy = false; shape = ''; send({ type: 'list' }); }

  async function reopen() {
    interrupted = false;
    await api.storage.session.remove('interrupted');
    await api.runtime.sendMessage({ type: 'show-page', windowId });
    if (connected) refresh(); else connect();
  }

  async function copyDiagnostic() {
    await navigator.clipboard.writeText(JSON.stringify(state.diagnostic));
    $('notice-action').textContent = 'Copied';
  }

  $('refresh').addEventListener('click', refresh);
  $('period').addEventListener('change', () => { pick(); render(); });
  $('skip').addEventListener('change', () => { pick(); render(); });
  $('all-summary').addEventListener('change', (e) => toggleColumn('summary', e.target.checked));
  $('all-full').addEventListener('change', (e) => toggleColumn('full', e.target.checked));
  $('stop').addEventListener('click', () => send({ type: 'stop' }));
  $('go').addEventListener('click', () => {
    busy = false;
    const items = state.rows.flatMap((r) => TYPES.filter((type) => picked.has(core.key(r.id, type))).map((type) => ({ id: r.id, type })));
    send({ type: 'start', items });
    render();
  });

  api.runtime.onMessage.addListener((msg, sender) => {
    if (msg?.type === 'hello' && sender.tab?.windowId === windowId) { if (connected) follow(); else connect(); }
    return false;
  });
  api.tabs.onActivated.addListener((info) => { if (info.windowId === windowId) follow(); });
  api.tabs.onRemoved.addListener((id) => { if (id === tabId) { tabId = null; if (!connected) connect(); } });
  api.storage.onChanged.addListener(async (changes, area) => {
    if (area === 'local' && changes.done) {
      const now = new Set(changes.done.newValue || []);
      if ($('skip').checked) for (const k of now) if (!done.has(k)) picked.delete(k);
      done = now;
    }
    if (area === 'session') {
      if (changes.interrupted) interrupted = !!changes.interrupted.newValue;
      if (busy && !Object.keys(await api.storage.session.get(null)).some((k) => k.startsWith('job:'))) busy = false;
    }
    render();
  });

  (async () => {
    windowId = (await api.windows.getCurrent()).id;
    done = new Set((await api.storage.local.get('done')).done || []);
    interrupted = !!(await api.storage.session.get('interrupted')).interrupted;
    connect();
  })();
})();
