// Saves files to Downloads/ebay-statements/ and opens the eBay page when the icon is clicked.
const api = globalThis.browser ?? globalThis.chrome;
const PAGE = 'https://www.ebay.fr/mes/transaction-reports?q=statement';
const SAFE_PATH = /^ebay-statements\/(?:(?:summary|detailed)\/[\w-]+\.pdf|report\.txt)$/;

api.action.onClicked.addListener(() => api.tabs.create({ url: PAGE }));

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
    const id = await api.downloads.download({ url, filename: path, conflictAction: 'overwrite', saveAs: false });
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

api.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg?.type !== 'save') return false;
  save(msg).then(reply, (e) => reply({ ok: false, error: e.message }));
  return true;
});
