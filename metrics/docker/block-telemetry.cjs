// Preloaded into every Node process of the metrics image (NODE_OPTIONS=--require).
// The Lightdash CLI sends usage analytics with no opt-out and no timeout; without
// internet access each request waits for a TCP timeout. Failing the DNS lookup of the
// analytics host makes those requests fail at once, and nothing is ever sent.
const dns = require("dns");

const BLOCKED = new Set(["analytics.lightdash.com"]);
const lookup = dns.lookup;

dns.lookup = function blockedLookup(hostname, options, callback) {
  if (BLOCKED.has(String(hostname).toLowerCase())) {
    const cb = typeof options === "function" ? options : callback;
    const err = Object.assign(new Error(`lookup of ${hostname} blocked`), { code: "ENOTFOUND", hostname });
    process.nextTick(() => cb(err));
    return;
  }
  return lookup.apply(this, arguments);
};
