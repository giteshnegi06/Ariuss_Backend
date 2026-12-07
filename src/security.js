/* Security basics shared by every route: response headers and in-memory rate limits. */

export const isProd = process.env.NODE_ENV === "production";

/* Headers that stop the API being framed, sniffed or leaking referrers. JSON only, so a strict CSP is fine
   (Swagger docs, when switched on, need inline scripts and get their own relaxed policy). */
export function securityHeaders(req, res, next) {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "cross-origin", // the website (another origin) reads the public API
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  if (!req.path.startsWith("/api/docs")) res.set("Content-Security-Policy", "default-src 'none'; frame-ancestors 'none'");
  if (isProd) res.set("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  // signed-in responses must never be stored by shared caches
  if (req.get("authorization")) res.set("Cache-Control", "no-store");
  next();
}

/* Fixed-window rate limit kept in memory: at most `max` hits per `windowMs` for each key. */
export function rateLimit({ windowMs, max, key = (req) => req.ip, message = "Too many requests. Please wait a few minutes and try again." }) {
  const hits = new Map();
  setInterval(() => { const now = Date.now(); for (const [k, v] of hits) if (v.reset < now) hits.delete(k); }, windowMs).unref();
  const limiter = (req, res, next) => {
    const k = key(req), now = Date.now();
    let h = hits.get(k);
    if (!h || h.reset < now) { h = { n: 0, reset: now + windowMs }; hits.set(k, h); }
    if (++h.n > max) {
      res.set("Retry-After", String(Math.ceil((h.reset - now) / 1000)));
      return res.status(429).json({ error: message });
    }
    next();
  };
  limiter.clear = (req) => hits.delete(key(req)); // e.g. after a successful login
  return limiter;
}

/* At most `max` open connections per IP (for the live-updates streams). */
export function connectionLimit(max) {
  const open = new Map();
  return (req, res, next) => {
    const n = open.get(req.ip) || 0;
    if (n >= max) return res.status(429).json({ error: "Too many open connections" });
    open.set(req.ip, n + 1);
    req.on("close", () => { const m = (open.get(req.ip) || 1) - 1; m ? open.set(req.ip, m) : open.delete(req.ip); });
    next();
  };
}
