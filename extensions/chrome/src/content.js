(() => {
  if (window.__rfeLoaded) return;
  window.__rfeLoaded = true;
  const api = globalThis.browser ?? globalThis.chrome;
  const cfg = globalThis.RFE_CONFIG;
  const core = globalThis.RFE_CORE;
  const BASE = `${location.origin}/mes/ajax/transaction-reports`;

  class StopError extends Error {}      // l'utilisateur a cliqué sur Arrêter
  class HaltError extends Error {}      // eBay bloque ou demande une connexion : on n'insiste pas

  let abort = null;
  const sleep = (ms) => new Promise((ok, ko) => {
    const signal = abort?.signal;
    if (signal?.aborted) return ko(new StopError());
    const stop = () => { clearTimeout(t); ko(new StopError()); };
    const t = setTimeout(() => { signal?.removeEventListener('abort', stop); ok(); }, ms);
    signal?.addEventListener('abort', stop, { once: true });
  });

  // ---------- Accès à eBay, avec la session déjà ouverte ----------
  const LOGIN = 'eBay demande une connexion ou une vérification. Recharge la page, télécharge un relevé à la main, puis relance.';
  const REFUSED = 'eBay a refusé la demande. J\'arrête par prudence : réessaie plus tard.';

  async function get(path, params, accept) {
    let busy = false;
    for (let n = 1; ; n++) {
      let res;
      try {
        res = await fetch(`${BASE}/${path}?${core.query(params)}`, {
          credentials: 'include', headers: { Accept: accept }, signal: abort.signal
        });
      } catch (e) {
        if (abort.signal.aborted) throw new StopError();
        if (n >= cfg.attempts) throw new Error('Connexion à eBay impossible');
        await sleep(cfg.retryMs);
        continue;
      }
      if (res.status === 401 || /^signin\./.test(new URL(res.url).hostname)) throw new HaltError(LOGIN);
      if (res.status === 403) throw new HaltError(REFUSED);
      if (res.status === 429 || res.status === 503) {
        if (busy) throw new HaltError(REFUSED);
        busy = true;
        ui.note('eBay est occupé, je patiente une minute...');
        await sleep(cfg.busyMs);
        continue;
      }
      if (res.ok) return res;
      if (n >= cfg.attempts) throw new Error(`eBay a répondu ${res.status}`);
      await sleep(cfg.retryMs);
    }
  }

  async function getJson(path, params) {
    const res = await get(path, params, 'application/json, text/plain, */*');
    let data;
    try { data = await res.json(); } catch { throw new HaltError(LOGIN); }
    if (data?.error === 'auth_required') throw new HaltError(LOGIN);
    return data;
  }

  async function getPage(offset) {
    const page = core.parsePage(await getJson('get', { limit: cfg.pageSize, offset, q: 'statement' }));
    if (!page) throw new Error('La liste des relevés est illisible : eBay a peut-être changé sa page');
    page.rows.forEach((r) => { r.offset = offset; });
    return page;
  }

  async function listAll() {
    const rows = new Map();
    for (let p = 0, offset = 0; p < cfg.maxPages; p++) {
      ui.note(`Lecture de la liste, page ${p + 1}...`);
      const page = await getPage(offset);
      const before = rows.size;
      page.rows.forEach((r) => { if (r.id) rows.set(r.id, r); });
      if (!page.next || rows.size === before) break;
      offset = Number(page.next.offset);
      await sleep(cfg.pauseMs);
    }
    return core.assignNames([...rows.values()]);
  }

  const toB64 = (blob) => new Promise((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(r.result.slice(r.result.indexOf(',') + 1));
    r.onerror = () => ko(new Error('Lecture du fichier impossible'));
    r.readAsDataURL(blob);
  });

  async function save(path, blob, mime) {
    const answer = await api.runtime.sendMessage({ type: 'save', path, b64: await toB64(blob), mime });
    if (!answer?.ok) throw new Error(answer?.error || 'Enregistrement impossible');
  }

  async function fetchPdf(params) {
    const res = await get('download', params, 'application/pdf');
    const buf = await res.arrayBuffer();
    if (core.isPdf(new Uint8Array(buf))) return new Blob([buf], { type: 'application/pdf' });
    let data = null;
    try { data = JSON.parse(new TextDecoder().decode(buf)); } catch { /* ni PDF ni JSON */ }
    if (data?.error === 'auth_required') throw new HaltError(LOGIN);
    throw new Error('eBay n\'a pas renvoyé un vrai PDF');
  }

  // ---------- Mémoire locale : évite de reprendre ce qui est déjà téléchargé ----------
  const doneKey = (id, type) => `${id}|${type}`;
  const loadDone = async () => new Set((await api.storage.local.get('done')).done || []);
  const saveDone = (set) => api.storage.local.set({ done: [...set] });

  // ---------- Déroulé ----------
  async function run(opts) {
    abort = new AbortController();
    const done = await loadDone();
    const tasks = [];
    let halted = null;
    window.addEventListener('beforeunload', warn);
    ui.start();
    try {
      let rows = await listAll();
      if (!rows.length) throw new HaltError('Aucun relevé financier trouvé sur ce compte.');
      if (opts.limit) rows = rows.slice(0, opts.limit);
      for (const type of ['summary', 'full']) {
        if (!opts[type]) continue;
        for (const row of rows) {
          const t = { row, type, status: 'todo', path: core.pathFor(row, type) };
          if (opts.onlyNew && done.has(doneKey(row.id, type))) t.status = 'skipped';
          else if (row[type].state === 'absent') { t.status = 'failed'; t.error = 'non proposé par eBay'; }
          tasks.push(t);
        }
      }
      ui.progress(tasks);

      const download = async (t) => {
        ui.note(`Téléchargement : ${t.row.stem} (${t.type === 'summary' ? 'récapitulatif' : 'détaillé'})`);
        try {
          await save(t.path, await fetchPdf(t.row[t.type].params), 'application/pdf');
          t.status = 'done';
          done.add(doneKey(t.row.id, t.type));
          await saveDone(done);
        } catch (e) {
          if (e instanceof StopError || e instanceof HaltError) throw e;
          t.status = 'failed';
          t.error = e.message;
        }
        ui.progress(tasks);
        await sleep(cfg.pauseMs);
      };

      for (const t of tasks) if (t.status === 'todo' && t.row[t.type].state === 'ready') await download(t);
      await prepareAndDownload(tasks.filter((t) => t.status === 'todo'), download, tasks);
    } catch (e) {
      halted = e instanceof StopError ? 'Arrêté. Relance quand tu veux, je reprendrai où on en était.' : e.message;
    }
    abort = new AbortController();
    if (tasks.length) await save(`${core.ROOT}/rapport.txt`, new Blob(['\ufeff' + report(tasks, halted)]), 'text/plain').catch(() => {});
    window.removeEventListener('beforeunload', warn);
    abort = null;
    ui.finish(tasks, halted);
  }

  // Demande les relevés par petits groupes, attend eBay, télécharge dès que c'est prêt.
  async function prepareAndDownload(queue, download, all) {
    const waiting = [];
    const begin = Date.now();
    while (queue.length || waiting.length) {
      while (queue.length && waiting.length < cfg.prepareWindow) {
        const t = queue.shift();
        const { state, params } = t.row[t.type];
        if (state === 'request') {
          ui.note(`Demande à eBay : ${t.row.stem}`);
          try {
            await getJson('request/get', params);
          } catch (e) {
            if (e instanceof StopError || e instanceof HaltError) throw e;
            t.status = 'failed'; t.error = e.message; ui.progress(all);
            continue;
          }
          await sleep(cfg.pauseMs);
        }
        t.status = 'waiting'; t.since = Date.now();
        waiting.push(t);
        ui.progress(all);
      }
      if (!waiting.length) break;
      ui.waiting(waiting.length, queue.length, begin);
      await sleep(cfg.pollMs);

      const fresh = new Map();
      for (const offset of new Set(waiting.map((t) => t.row.offset))) {
        try {
          (await getPage(offset)).rows.forEach((r) => fresh.set(r.id, r));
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
          t.status = 'late'; t.error = 'pas encore prêt chez eBay, relance plus tard';
          ui.progress(all);
        }
      }
    }
  }

  function report(tasks, halted) {
    const label = { done: 'OK', skipped: 'DÉJÀ TÉLÉCHARGÉ', failed: 'ÉCHEC', late: 'PAS ENCORE PRÊT', todo: 'NON TRAITÉ', waiting: 'EN PRÉPARATION' };
    const lines = [...tasks].sort((a, b) => a.path.localeCompare(b.path))
      .map((t) => `${label[t.status].padEnd(16)} ${t.path.replace(`${core.ROOT}/`, '')}${t.error ? `  (${t.error})` : ''}`);
    const months = [...new Set(tasks.map((t) => t.row.month).filter(Boolean))].sort();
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
    return [`Relevés financiers eBay, rapport du ${new Date().toLocaleString('fr-FR')}`,
      halted ? `Interruption : ${halted}` : 'Terminé',
      gaps.length ? `Mois sans relevé dans la liste eBay : ${gaps.join(', ')}` : 'Aucun mois manquant dans la période', '', ...lines, ''].join('\r\n');
  }

  const warn = (e) => { e.preventDefault(); e.returnValue = ''; };

  // ---------- Panneau ----------
  const ui = (() => {
    const host = document.createElement('div');
    host.id = 'rfe-panel';
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
<style>
:host{all:initial;position:fixed;right:20px;bottom:20px;z-index:2147483000}
*{box-sizing:border-box}
.card{width:340px;max-width:calc(100vw - 40px);background:#fff;color:#1c1f23;border:1px solid #d5d9de;border-radius:12px;box-shadow:0 10px 32px rgba(15,23,42,.18);font:14px/1.45 system-ui,sans-serif;overflow:hidden}
header{display:flex;align-items:center;justify-content:space-between;padding:12px 16px;border-bottom:1px solid #e8ebee}
h2{font-size:15px;font-weight:650;margin:0}
.body{padding:14px 16px 16px;display:grid;gap:12px}
label{display:flex;gap:8px;align-items:center;cursor:pointer}
label.col{flex-direction:column;align-items:stretch;gap:4px;font-weight:600}
select{font:inherit;padding:8px;border:1px solid #aeb5bd;border-radius:8px;background:#fff;color:inherit}
input{width:16px;height:16px;margin:0;accent-color:#0f6b57}
button{font:inherit;cursor:pointer;border-radius:8px}
.go{background:#0f6b57;color:#fff;border:0;padding:10px;font-weight:650}
.go:hover{background:#0b5546}.go:disabled{background:#8fa8a1;cursor:not-allowed}
.stop{background:#fff;color:#1c1f23;border:1px solid #aeb5bd;padding:9px;font-weight:600}
.min{background:none;border:0;padding:2px 8px;font-size:18px;line-height:1;color:#4a525b}
:focus-visible{outline:2px solid #0f6b57;outline-offset:2px}
.bar{height:8px;background:#e8ebee;border-radius:4px;overflow:hidden;margin-top:4px}
.bar i{display:block;height:100%;width:0;background:#0f6b57;transition:width .3s}
.line{display:flex;justify-content:space-between}
.note{display:flex;gap:10px;align-items:flex-start;min-height:42px}
.spin{flex:none;width:16px;height:16px;margin-top:2px;border:2px solid #cfd5da;border-top-color:#0f6b57;border-radius:50%;animation:s .9s linear infinite}
@keyframes s{to{transform:rotate(1turn)}}
@media(prefers-reduced-motion:reduce){.spin{animation-duration:4s}}
.msg{background:#fdf3e1;border:1px solid #ecd3a0;border-radius:8px;padding:10px}
.msg.ok{background:#e8f4f0;border-color:#b5d9ce}
.hint{color:#555e68;font-size:13px;margin:0}
[hidden]{display:none!important}
</style>
<section class="card" aria-label="Télécharger mes relevés financiers">
<header><h2>Télécharger mes relevés</h2><button class="min" aria-label="Réduire" aria-expanded="true">−</button></header>
<div class="body">
 <div class="msg" id="msg" role="status" hidden></div>
 <form id="form" class="body" style="padding:0">
  <label class="col">Période<select id="limit"><option value="0">Tous les relevés</option><option value="12">12 derniers mois</option><option value="2">2 derniers mois (essai)</option></select></label>
  <label><input type="checkbox" id="summary" checked>Récapitulatifs</label>
  <label><input type="checkbox" id="full" checked>Relevés détaillés</label>
  <label><input type="checkbox" id="onlyNew" checked>Ignorer ceux déjà téléchargés</label>
  <button class="go">Tout télécharger</button>
 </form>
 <div id="run" class="body" style="padding:0" hidden>
  <div id="bs"><div class="line"><span>Récapitulatifs</span><span id="ns"></span></div><div class="bar"><i id="ws"></i></div></div>
  <div id="bf"><div class="line"><span>Relevés détaillés</span><span id="nf"></span></div><div class="bar"><i id="wf"></i></div></div>
  <div class="note" role="status"><span class="spin"></span><span id="note"></span></div>
  <p class="hint">Garde cet onglet ouvert jusqu'à la fin.</p>
  <button class="stop" type="button">Arrêter</button>
 </div>
</div></section>`;
    const $ = (s) => root.querySelector(s);
    let clock = null;
    const note = (text) => { clearInterval(clock); clock = null; $('#note').textContent = text; };
    const form = $('#form');
    const sync = () => { $('.go').disabled = !$('#summary').checked && !$('#full').checked; };
    form.addEventListener('change', sync);
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      run({ limit: Number($('#limit').value), summary: $('#summary').checked, full: $('#full').checked, onlyNew: $('#onlyNew').checked });
    });
    $('.stop').addEventListener('click', () => { note('Arrêt en cours...'); abort?.abort(); });
    $('.min').addEventListener('click', (e) => {
      const body = $('.card > .body');
      body.hidden = !body.hidden;
      e.target.textContent = body.hidden ? '+' : '−';
      e.target.setAttribute('aria-expanded', String(!body.hidden));
      e.target.setAttribute('aria-label', body.hidden ? 'Agrandir' : 'Réduire');
    });
    document.documentElement.append(host);
    return {
      note,
      start() { form.hidden = true; $('#msg').hidden = true; $('#run').hidden = false; $('#bs').hidden = $('#bf').hidden = true; note('Lecture de la liste...'); },
      progress(tasks) {
        for (const [type, k] of [['summary', 's'], ['full', 'f']]) {
          const mine = tasks.filter((t) => t.type === type);
          $(`#b${k}`).hidden = !mine.length;
          const ok = mine.filter((t) => t.status === 'done' || t.status === 'skipped').length;
          $(`#n${k}`).textContent = `${ok} / ${mine.length}`;
          $(`#w${k}`).style.width = `${mine.length ? (100 * ok) / mine.length : 0}%`;
        }
      },
      waiting(n, left, begin) {
        clearInterval(clock);
        const draw = () => {
          const s = Math.round((Date.now() - begin) / 1000);
          $('#note').textContent = `eBay prépare ${n} relevé${n > 1 ? 's' : ''}${left ? `, encore ${left} à demander ensuite` : ''}. Attente : ${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
        };
        draw();
        clock = setInterval(draw, 1000);
      },
      finish(tasks, halted) {
        note('');
        const count = (s) => tasks.filter((t) => t.status === s).length;
        const parts = [`${count('done')} téléchargé(s)`];
        if (count('skipped')) parts.push(`${count('skipped')} déjà présent(s)`);
        if (count('late')) parts.push(`${count('late')} pas encore prêt(s)`);
        if (count('failed')) parts.push(`${count('failed')} en échec`);
        const clean = !halted && !count('late') && !count('failed');
        const msg = $('#msg');
        msg.classList.toggle('ok', clean);
        msg.textContent = `${halted ? `${halted} ` : clean ? 'Terminé. ' : 'Terminé, avec des manques. '}${tasks.length ? `${parts.join(', ')}. Détail dans Téléchargements/releves-ebay/rapport.txt.` : ''}`;
        msg.hidden = false;
        $('#run').hidden = true;
        form.hidden = false;
      }
    };
  })();
})();
