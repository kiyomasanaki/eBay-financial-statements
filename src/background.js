// Enregistre les fichiers dans Téléchargements/releves-ebay/ et ouvre la page eBay au clic sur l'icône.
const api = globalThis.browser ?? globalThis.chrome;
const PAGE = 'https://www.ebay.fr/mes/transaction-reports?q=statement';
const SAFE_PATH = /^releves-ebay\/(?:(?:recapitulatif|detaille)\/[\w-]+\.pdf|rapport\.txt)$/;

api.action.onClicked.addListener(() => api.tabs.create({ url: PAGE }));

// Chrome : pas de createObjectURL dans un service worker, on passe par data:.
// Firefox : data: est refusé par l'API downloads, on passe par un blob.
function toUrl(b64, mime) {
  if (typeof URL.createObjectURL !== 'function') return `data:${mime};base64,${b64}`;
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  return URL.createObjectURL(new Blob([bytes], { type: mime }));
}

async function save({ path, b64, mime }) {
  if (!SAFE_PATH.test(path)) throw new Error('Chemin refusé');
  const url = toUrl(b64, mime);
  try {
    const id = await api.downloads.download({ url, filename: path, conflictAction: 'overwrite', saveAs: false });
    for (;;) {
      const [item] = await api.downloads.search({ id });
      if (!item) throw new Error('Téléchargement introuvable');
      if (item.state === 'complete') return { ok: true };
      if (item.state === 'interrupted') throw new Error(`Enregistrement interrompu (${item.error || 'inconnu'})`);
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
