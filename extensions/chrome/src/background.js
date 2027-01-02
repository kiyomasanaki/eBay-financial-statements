// Opens the side panel and the eBay page, saves files to Downloads/ebay-statements/,
// and keeps the working eBay tab from being discarded.
const api = globalThis.browser ?? globalThis.chrome;
const PAGE = '/mes/transaction-reports?q=statement';
const PAGE_MATCH = api.runtime.getManifest().content_scripts[0].matches; // the manifest holds the only list of sites
const SITES = PAGE_MATCH.map((match) => new URL(match).origin);
const SAFE_PATH = /^ebay-statements\/(?:(?:summary|detailed)\/[\w-]+\.pdf|report\.txt)$/;

api.action.onClicked.addListener((tab) => {
  // Must run before any await: browsers only open the panel during the click itself.
  const opening = api.sidebarAction ? api.sidebarAction.open() : api.sidePanel.open({ windowId: tab.windowId });
  Promise.resolve(opening).catch((e) => console.error(e));
  showPage(tab.windowId).catch((e) => console.error(e));
});

const siteOf = (url) => SITES.find((site) => url?.startsWith(`${site}/`)) || null;

// The eBay site of the active tab first, then a statements page already open, then the usual site.
async function showPage(windowId) {
  const [active] = await api.tabs.query({ windowId, active: true });
  const here = siteOf(active?.url);
  const tabs = (await api.tabs.query({ windowId, url: PAGE_MATCH })).filter((t) => !here || siteOf(t.url) === here);
  const tab = tabs.find((t) => t.active) || tabs[0];
  if (tab) await api.tabs.update(tab.id, { active: true });
  else await api.tabs.create({ windowId, url: (here || await usualSite()) + PAGE });
}

async function usualSite() {
  const { site, done } = await api.storage.local.get(['site', 'done']);
  if (SITES.includes(site)) return site;
  if (done) return 'https://www.ebay.fr';      // used before the other sites were supported
  return siteForLanguage(navigator.language);
}

// "en-GB" -> ebay.co.uk, "nl-BE" -> benl.ebay.be, "de" -> ebay.de, anything else -> ebay.com
function siteForLanguage(tag) {
  const [language, ...rest] = tag.toLowerCase().split('-');
  const region = rest.at(-1) || (/^(?:fr|de|it|es|nl|pl)$/.test(language) ? language : '');
  const sites = region ? SITES.filter((site) => site.endsWith(`.${region === 'gb' ? 'uk' : region}`)) : [];
  return sites.find((site) => site.includes(`.${region}${language}.`)) || sites[0] || 'https://www.ebay.com';
}

// ---------- Working tab ----------
// One record per working tab, in storage.session so it survives the service worker going idle.
const jobKey = (tabId) => `job:${tabId}`;
const readJob = async (tabId) => (await api.storage.session.get(jobKey(tabId)))[jobKey(tabId)];
const setDiscardable = (tabId, autoDiscardable) => api.tabs.update(tabId, { autoDiscardable }).catch(() => {});

let queue = Promise.resolve();
const inOrder = (task) => {
  const result = queue.then(task);
  queue = result.catch(() => {});
  return result;
};

// Is this tab still downloading? A tab that exists but stays silent counts as working: it may only be slow.
const PING_MS = 3000;
async function isWorking(tabId) {
  let timer;
  const silent = new Promise((ok) => { timer = setTimeout(ok, PING_MS, true); });
  const answer = api.tabs.sendMessage(tabId, { type: 'ping' }).then((a) => !!a?.running, () => false);
  try { return await Promise.race([answer, silent]); } finally { clearTimeout(timer); }
}

// Runs the task only if the record is still the one that was checked.
const ifSameJob = (tabId, id, task) => inOrder(async () => { if ((await readJob(tabId))?.id === id) await task(tabId); });

// The record is also the lock shared by every eBay site: navigator.locks stops at one site.
// Returns the record in the way, or null once this tab holds the lock.
async function claim(tabId) {
  const other = Object.entries(await api.storage.session.get(null)).find(([k]) => k.startsWith('job:') && k !== jobKey(tabId));
  if (other) return { tabId: Number(other[0].slice(4)), id: other[1].id };
  const known = await readJob(tabId);
  const original = known ? known.original : (await api.tabs.get(tabId)).autoDiscardable ?? true;
  await api.storage.session.set({ [jobKey(tabId)]: { original, id: crypto.randomUUID() } });
  await api.storage.session.remove('interrupted');
  await setDiscardable(tabId, false);
  return null;
}

// Other tabs are asked outside the queue, so a silent one delays nobody else.
async function jobBegin(tabId) {
  for (;;) {
    const other = await inOrder(() => claim(tabId));
    if (!other) return { ok: true };
    if (await isWorking(other.tabId)) return { ok: false, busy: true };
    await ifSameJob(other.tabId, other.id, jobEnd);
  }
}

async function jobEnd(tabId) {
  const job = await readJob(tabId);
  if (!job) return;
  await setDiscardable(tabId, job.original);
  await api.storage.session.remove(jobKey(tabId));
}

async function jobLost(tabId) {
  if (!(await readJob(tabId))) return;
  await jobEnd(tabId);
  await api.storage.session.set({ interrupted: { at: Date.now() } });
}

api.tabs.onRemoved.addListener((tabId) => { inOrder(() => jobLost(tabId)); });
api.tabs.onUpdated.addListener((tabId, change) => {
  if (!change.status) return;
  (async () => {
    const job = await inOrder(() => readJob(tabId));
    if (job && !(await isWorking(tabId))) await ifSameJob(tabId, job.id, jobLost);
  })().catch((e) => console.error(e));
});

// ---------- Files ----------
// Chrome: no createObjectURL in a service worker, so use data:.
// Firefox: the downloads API rejects data:, so use a blob.
function toUrl(b64, mime) {
  if (typeof URL.createObjectURL !== 'function') return `data:${mime};base64,${b64}`;
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

async function save({ path, b64, mime }) {
  if (!SAFE_PATH.test(path)) throw new Error('Path rejected');
  const url = toUrl(b64, mime);
  try {
    // A PDF is never replaced: the browser adds (1) to the new name. Only the report is.
    const conflictAction = path.endsWith('.pdf') ? 'uniquify' : 'overwrite';
    const id = await api.downloads.download({ url, filename: path, conflictAction, saveAs: false });
    for (;;) {
      const [item] = await api.downloads.search({ id });
      if (!item) throw new Error('Download not found');
      if (item.state === 'complete') return { ok: true };
      if (item.state === 'interrupted') throw new Error(`Saving was interrupted (${item.error || 'unknown'})`);
      await new Promise((r) => setTimeout(r, 150));
    }
  } finally {
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
  }
}

const HANDLERS = {
  save: (msg) => save(msg),
  'job-begin': (_msg, tabId) => jobBegin(tabId),
  'job-end': (_msg, tabId) => inOrder(() => jobEnd(tabId)),
  // A page that has just loaded cannot be working: an open record means the job died with the old page.
  hello: async (_msg, tabId, url) => {
    await inOrder(() => jobLost(tabId));
    if (siteOf(url)) await api.storage.local.set({ site: siteOf(url) });
  },
  'show-page': (msg) => showPage(msg.windowId)
};

api.runtime.onMessage.addListener((msg, sender, reply) => {
  const handler = HANDLERS[msg?.type];
  if (!handler) return false;
  handler(msg, sender.tab?.id, sender.url).then((r) => reply(r ?? { ok: true }), (e) => reply({ ok: false, error: e.message }));
  return true;
});
