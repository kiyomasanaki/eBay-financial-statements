// Réglages de rythme : volontairement lents, un fichier à la fois.
globalThis.RFE_CONFIG = {
  pageSize: 30,
  maxPages: 20,
  pauseMs: 1500,          // pause entre deux requêtes
  pollMs: 15000,          // même rythme que la page eBay
  prepareTimeoutMs: 15 * 60 * 1000, // au-delà, le relevé est noté « pas encore prêt »
  prepareWindow: 5,       // relevés complets demandés en même temps
  retryMs: 5000,
  busyMs: 60000,          // attente si eBay répond « trop de requêtes »
  attempts: 3
};
