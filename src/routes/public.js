/* Unauthenticated endpoints the website itself calls. */
import { Router } from "express";
import crypto from "node:crypto";
import { q, run, toProduct, toCategory, toSlide, getSettings } from "../db.js";
import { SOURCES } from "./leads.js";
import { emit, publicLive, onPublicChange } from "../events.js";
import { PRODUCT_SQL, CATEGORY_SQL, INSPO_SQL } from "./catalog.js";
import { DEALER_SQL } from "./dealers.js";
import { toDealer, toInspo } from "../db.js";

const r = Router();

/* Tiny in-memory rate limit: 8 submissions per IP per 10 minutes. */
const hits = new Map();
function limit(req, res, next) {
  const now = Date.now(), key = req.ip;
  const list = (hits.get(key) || []).filter((t) => now - t < 10 * 6e4);
  if (list.length >= 8) return res.status(429).json({ error: "Too many submissions, please try again later." });
  list.push(now); hits.set(key, list); next();
}

const clip = (v, n = 500) => (v == null || v === "" ? null : String(v).trim().slice(0, n));

r.post("/leads", limit, async (req, res) => {
  const b = req.body || {};
  if (b.website) return res.status(201).json({ ok: true }); // honeypot field: bots fill it, people don't
  const source = SOURCES.includes(b.source) ? b.source : "enquiry";
  const name = clip(b.name, 120);
  const phone = clip([b.code, b.phone || b.mobile].filter(Boolean).join(" "), 30);
  if (!name || (!phone && !b.email)) return res.status(400).json({ error: "name and a phone number or email are required" });
  const { rows } = await run(`INSERT INTO leads (source, name, phone, email, city, state, pincode, message, topic, product, shop_size, page, stage)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`, [
    source, name, phone, clip(b.email, 160), clip(b.city, 80), clip(b.state, 80), clip(b.pincode, 10),
    clip(b.message, 2000), clip(b.topic, 80), clip(b.product, 160), clip(b.space || b.shop_size, 60), clip(b.page, 200),
    source === "franchise" ? "apply" : null]);
  res.status(201).json({ ok: true, id: rows[0].id });
  emit("lead", { action: "created", id: rows[0].id, name, source, city: clip(b.city, 80) });
});

/* Everything the site needs to render, in the same shape as assets/js/data.js, plus the dealers page.
   Built once and kept in memory until the admin changes something, so thousands of visitors
   refetching after a live update cost one set of database queries, not thousands. */
let built = null; // Promise<catalogue> of the last good copy
let builtAt = 0, pending = null, gen = 0;
// edited here: drop the saved copy (and any build started before the edit)
onPublicChange(() => { built = null; pending = null; gen++; });
/* Hosts like Vercel run several copies of the API at once, and a change made through one copy doesn't
   reach the others' memory. So a saved catalogue is reused for at most 5 seconds. */
const MAX_AGE = 5000;

async function buildCatalog() {
  const [s, cats, prods, slides, dealers, inspo] = await Promise.all([
    getSettings(),
    q(`${CATEGORY_SQL} ORDER BY c.sort, c.name`),
    q(`${PRODUCT_SQL} WHERE p.published ORDER BY p.sort, p.name`),
    q("SELECT * FROM hero_slides WHERE active ORDER BY sort, id"),
    q(`${DEALER_SQL} WHERE d.active ORDER BY d.state, d.city, d.name`),
    q(`${INSPO_SQL} WHERE i.active ORDER BY i.sort, i.id`),
  ]);
  const { heroTitle, dealersPage, inspirationSeeded, ...CONFIG } = s;
  const dealersOn = dealersPage !== "off";
  const out = {
    CONFIG,
    heroTitle,
    CATEGORIES: Object.fromEntries(cats.map((c) => [c.key, toCategory(c)])),
    PRODUCTS: prods.map(toProduct).map(({ published, sort, created_at, updated_at, ...p }) => p),
    HERO: slides.map(toSlide).map(({ video, poster, alt }) => ({ video, poster, alt })),
    INSPIRATION: inspo.map(toInspo).map(({ id, img, alt, image }) => ({ id, img, alt, image })),
    DEALERS: { enabled: dealersOn, dealers: dealersOn ? dealers.map(publicDealer) : [] },
  };
  // Same content = same version on every copy of the API, so browsers redraw only when something changed
  return { version: crypto.createHash("sha1").update(JSON.stringify(out)).digest("hex").slice(0, 16), ...out };
}
const publicDealer = (r) => { const { email, lead_id, active, created_at, updated_at, ...d } = toDealer(r); return d; };
export function getCatalog() {
  if (built && Date.now() - builtAt <= MAX_AGE) return built;
  if (!pending) {
    const g = gen;
    pending = buildCatalog()
      .then((d) => { if (g === gen) { built = Promise.resolve(d); builtAt = Date.now(); } return d; })
      .finally(() => { if (g === gen) pending = null; });
  }
  // database hiccup: keep serving the last good copy if there is one
  return pending.catch((e) => { if (built) return built; throw e; });
}

r.get("/catalog", async (req, res) => {
  res.set("Cache-Control", "no-cache"); // always check: unchanged content comes back as a tiny 304
  res.json(await getCatalog());
});

/* Live channel for the website: `event: content` whenever something visitors can see changes. */
r.get("/live", publicLive);

r.get("/products", async (req, res) => {
  const all = (await getCatalog()).PRODUCTS;
  res.set("Cache-Control", "no-cache");
  res.json(req.query.cat ? all.filter((p) => p.cat === req.query.cat) : all);
});

/* The website's "Our Dealers" page. The admin can switch the whole page off (setting dealersPage = "off");
   then `enabled` is false, no dealers are sent, and the site hides the page and its menu link. */
r.get("/dealers", async (req, res) => {
  res.set("Cache-Control", "no-cache");
  res.json((await getCatalog()).DEALERS);
});

export default r;
