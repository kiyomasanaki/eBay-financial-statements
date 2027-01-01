// Pacing settings: slow on purpose, one file at a time.
globalThis.RFE_CONFIG = {
  pageSize: 30,
  maxPages: 20,
  pauseMs: 1500,          // pause between two requests
  pollMs: 15000,          // same pace as the eBay page
  prepareTimeoutMs: 15 * 60 * 1000, // after this, the statement is marked "not ready yet"
  prepareWindow: 5,       // detailed statements requested at the same time
  retryMs: 5000,
  busyMs: 60000,          // wait when eBay answers "too many requests"
  attempts: 3
};
