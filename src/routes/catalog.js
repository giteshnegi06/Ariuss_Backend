/* Products, categories, hero slides and site settings: everything the website renders. */
import { Router } from "express";
import { q, one, run, tx, toProduct, toCategory, toSlide, toInspo, getSettings, NOW, mediaJoin, mediaCols } from "../db.js";
import { swapImage, releaseImage, useImage } from "./media.js";

export const products = Router();
export const categories = Router();
export const slides = Router();
export const inspiration = Router();
export const settings = Router();

const slug = (s) => String(s).toLowerCase().normalize("NFKD").replace(/[^\w\s-]/g, "").trim().replace(/[\s_]+/g, "-").replace(/-+/g, "-");
const arr = (v) => (Array.isArray(v) ? v.map(String).map((s) => s.trim()).filter(Boolean) : typeof v === "string" ? v.split(",").map((s) => s.trim()).filter(Boolean) : []);
/* Products/categories joined with their uploaded photo's sizes and blur preview. */
export const PRODUCT_SQL = `SELECT p.*, ${mediaCols("m", "img")} FROM products p ${mediaJoin("p.img", "m")}`;
export const CATEGORY_SQL = `SELECT c.*, ${mediaCols("mh", "hero")}, ${mediaCols("mt", "tile")} FROM categories c ${mediaJoin("c.hero", "mh")} ${mediaJoin("c.tile", "mt")}`;
const getProduct = async (id) => toProduct(await one(`${PRODUCT_SQL} WHERE p.id = ?`, [id]));
const getCategory = async (key) => toCategory(await one(`${CATEGORY_SQL} WHERE c.key = ?`, [key]));
const isId = (v) => /^\d+$/.test(String(v));

/* ---------------- products ---------------- */
products.get("/", async (req, res) => {
  const { cat, q: search, published } = req.query;
  const where = [], args = [];
  if (cat) { where.push("p.cat = ?"); args.push(cat); }
  if (published === "true" || published === "false") { where.push("p.published = ?"); args.push(published === "true"); }
  if (search) { where.push("(p.name ILIKE ? OR p.code ILIKE ? OR p.series ILIKE ?)"); args.push(`%${search}%`, `%${search}%`, `%${search}%`); }
  const rows = await q(`${PRODUCT_SQL}${where.length ? ` WHERE ${where.join(" AND ")}` : ""} ORDER BY p.sort, p.name`, args);
  res.json(rows.map(toProduct));
});

products.get("/:id", async (req, res) => {
  const p = await getProduct(req.params.id);
  p ? res.json(p) : res.status(404).json({ error: "Product not found" });
});

function productFields(b) {
  return {
    cat: b.cat, series: b.series ?? null, name: b.name, code: b.code ?? null, type: b.type ?? null, material: b.material ?? null,
    size: b.size ?? null, img: b.img ?? null, badge: b.badge ?? "", finishes: JSON.stringify(arr(b.finishes)),
    features: JSON.stringify(arr(b.features)), desc: b.desc ?? "", published: b.published !== false, sort: Number(b.sort) || 0,
  };
}

products.post("/", async (req, res) => {
  const b = req.body || {};
  if (!b.name || !b.cat) return res.status(400).json({ error: "name and cat are required" });
  if (!(await one("SELECT 1 FROM categories WHERE key = ?", [b.cat]))) return res.status(400).json({ error: "Unknown category" });
  const base = slug(b.id || b.code || b.name);
  let id = base;
  for (let n = 2; await one("SELECT 1 FROM products WHERE id = ?", [id]); n++) id = `${base}-${n}`;
  const f = productFields(b);
  if (!("sort" in b)) f.sort = ((await one("SELECT MAX(sort) m FROM products")).m ?? -1) + 1;
  await run(`INSERT INTO products (id, cat, series, name, code, type, material, size, img, badge, finishes, features, "desc", published, sort)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [id, ...Object.values(f)]);
  await useImage(f.img, `product:${id}`);
  res.status(201).json(await getProduct(id));
});

async function updateProduct(req, res) {
  const cur = await getProduct(req.params.id);
  if (!cur) return res.status(404).json({ error: "Product not found" });
  const f = productFields({ ...cur, ...req.body });
  if (!f.name || !f.cat) return res.status(400).json({ error: "name and cat are required" });
  await run(`UPDATE products SET cat=?, series=?, name=?, code=?, type=?, material=?, size=?, img=?, badge=?, finishes=?, features=?, "desc"=?, published=?, sort=?, updated_at=${NOW} WHERE id=?`,
    [...Object.values(f), cur.id]);
  await swapImage(cur.img, f.img, `product:${cur.id}`);
  res.json(await getProduct(cur.id));
}
products.put("/:id", updateProduct);
products.patch("/:id", updateProduct);

products.delete("/:id", async (req, res) => {
  const { rows } = await run("DELETE FROM products WHERE id = ? RETURNING img", [req.params.id]);
  if (!rows.length) return res.status(404).json({ error: "Product not found" });
  await releaseImage(rows[0].img);
  res.status(204).end();
});

/* ---------------- categories ---------------- */
const FILTER_KEYS = ["type", "material"];
function categoryFields(c) {
  return {
    name: String(c.name || "").trim(), short: c.short || null, tagline: c.tagline || null, intro: c.intro || null,
    hero: c.hero || null, tile: c.tile || null,
    specs: JSON.stringify((Array.isArray(c.specs) ? c.specs : []).filter((x) => Array.isArray(x) && (x[0] || x[1])).map((x) => [String(x[0] || "").trim(), String(x[1] || "").trim()])),
    filter_key: FILTER_KEYS.includes(c.filterKey) ? c.filterKey : "type", filter_label: c.filterLabel || "Type",
    options: JSON.stringify(arr(c.options).filter((o, i, a) => a.findIndex((x) => x.toLowerCase() === o.toLowerCase()) === i)), sort: Number(c.sort) || 0,
  };
}

categories.get("/", async (req, res) => {
  const rows = await q(`SELECT x.*, (SELECT COUNT(*) FROM products p WHERE p.cat = x.key) AS products FROM (${CATEGORY_SQL}) x ORDER BY x.sort, x.name`);
  res.json(rows.map((r) => ({ ...toCategory(r), products: r.products })));
});

categories.post("/", async (req, res) => {
  const b = req.body || {};
  const f = categoryFields(b);
  if (!f.name) return res.status(400).json({ error: "name is required" });
  const base = slug(b.key || f.name) || "category";
  let key = base;
  for (let n = 2; await one("SELECT 1 FROM categories WHERE key = ?", [key]); n++) key = `${base}-${n}`;
  if (!("sort" in b)) f.sort = ((await one("SELECT MAX(sort) m FROM categories")).m ?? -1) + 1;
  await run(`INSERT INTO categories (key, name, short, tagline, intro, hero, tile, specs, filter_key, filter_label, options, sort)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [key, ...Object.values(f)]);
  await Promise.all([useImage(f.hero, `category:${key}:hero`), useImage(f.tile, `category:${key}:tile`)]);
  res.status(201).json({ ...(await getCategory(key)), products: 0 });
});

categories.put("/:key", async (req, res) => {
  const cur = await one("SELECT * FROM categories WHERE key = ?", [req.params.key]);
  if (!cur) return res.status(404).json({ error: "Category not found" });
  const f = categoryFields({ ...toCategory(cur), ...req.body });
  if (!f.name) return res.status(400).json({ error: "name is required" });
  await run("UPDATE categories SET name=?, short=?, tagline=?, intro=?, hero=?, tile=?, specs=?, filter_key=?, filter_label=?, options=?, sort=? WHERE key=?",
    [...Object.values(f), cur.key]);
  await Promise.all([swapImage(cur.hero, f.hero, `category:${cur.key}:hero`), swapImage(cur.tile, f.tile, `category:${cur.key}:tile`)]);
  const n = await one("SELECT COUNT(*) n FROM products WHERE cat = ?", [cur.key]);
  res.json({ ...(await getCategory(cur.key)), products: n.n });
});

/* A category can only be deleted once it has no products (move or delete them first). */
categories.delete("/:key", async (req, res) => {
  const n = await one("SELECT COUNT(*) n FROM products WHERE cat = ?", [req.params.key]);
  if (n.n) return res.status(409).json({ error: `This category still has ${n.n} product${n.n === 1 ? "" : "s"}. Move or delete them first.` });
  const { rows } = await run("DELETE FROM categories WHERE key = ? RETURNING hero, tile", [req.params.key]);
  if (!rows.length) return res.status(404).json({ error: "Category not found" });
  await Promise.all([releaseImage(rows[0].hero), releaseImage(rows[0].tile)]);
  res.status(204).end();
});

/* ---------------- hero slides ---------------- */
const allSlides = async () => (await q("SELECT * FROM hero_slides ORDER BY sort, id")).map(toSlide);
slides.get("/", async (req, res) => res.json(await allSlides()));

slides.post("/", async (req, res) => {
  const b = req.body || {};
  if (!b.poster) return res.status(400).json({ error: "poster is required" });
  const sort = ((await one("SELECT MAX(sort) m FROM hero_slides")).m ?? -1) + 1;
  const { rows } = await run("INSERT INTO hero_slides (video, poster, alt, sort, active) VALUES (?, ?, ?, ?, ?) RETURNING *",
    [b.video || null, b.poster, b.alt || "", sort, b.active !== false]);
  await useImage(b.poster, `slide:${rows[0].id}`);
  res.status(201).json(toSlide(rows[0]));
});

slides.put("/order", async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter(isId).map(Number) : null;
  if (!ids) return res.status(400).json({ error: "ids array is required" });
  await tx(async (c) => { for (const [i, id] of ids.entries()) await run("UPDATE hero_slides SET sort = ? WHERE id = ?", [i, id], c); });
  res.json(await allSlides());
});

slides.put("/:id", async (req, res) => {
  const cur = isId(req.params.id) && (await one("SELECT * FROM hero_slides WHERE id = ?", [Number(req.params.id)]));
  if (!cur) return res.status(404).json({ error: "Slide not found" });
  const s = { ...toSlide(cur), ...req.body };
  if (!s.poster) return res.status(400).json({ error: "poster is required" });
  const { rows } = await run("UPDATE hero_slides SET video=?, poster=?, alt=?, active=? WHERE id=? RETURNING *", [s.video || null, s.poster, s.alt || "", !!s.active, cur.id]);
  await swapImage(cur.poster, s.poster, `slide:${cur.id}`);
  res.json(toSlide(rows[0]));
});

slides.delete("/:id", async (req, res) => {
  const { rows } = isId(req.params.id) ? await run("DELETE FROM hero_slides WHERE id = ? RETURNING poster", [Number(req.params.id)]) : { rows: [] };
  if (!rows.length) return res.status(404).json({ error: "Slide not found" });
  await releaseImage(rows[0].poster);
  res.status(204).end();
});

/* ---------------- inspiration gallery (home page) ---------------- */
export const INSPO_SQL = `SELECT i.*, ${mediaCols("m", "img")} FROM inspiration i ${mediaJoin("i.img", "m")}`;
const allInspo = async () => (await q(`${INSPO_SQL} ORDER BY i.sort, i.id`)).map(toInspo);
inspiration.get("/", async (req, res) => res.json(await allInspo()));

inspiration.post("/", async (req, res) => {
  const b = req.body || {};
  if (!b.img) return res.status(400).json({ error: "Add a photo first" });
  const sort = ((await one("SELECT MAX(sort) m FROM inspiration")).m ?? -1) + 1;
  const { rows } = await run("INSERT INTO inspiration (img, alt, sort, active) VALUES (?, ?, ?, ?) RETURNING id",
    [b.img, String(b.alt || "").slice(0, 200), sort, b.active !== false]);
  await useImage(b.img, `inspiration:${rows[0].id}`);
  res.status(201).json((await allInspo()).find((x) => x.id === rows[0].id));
});

inspiration.put("/order", async (req, res) => {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids.filter(isId).map(Number) : null;
  if (!ids) return res.status(400).json({ error: "ids array is required" });
  await tx(async (c) => { for (const [i, id] of ids.entries()) await run("UPDATE inspiration SET sort = ? WHERE id = ?", [i, id], c); });
  res.json(await allInspo());
});

inspiration.put("/:id", async (req, res) => {
  const cur = isId(req.params.id) && (await one("SELECT * FROM inspiration WHERE id = ?", [Number(req.params.id)]));
  if (!cur) return res.status(404).json({ error: "Photo not found" });
  const s = { ...toInspo(cur), ...req.body };
  if (!s.img) return res.status(400).json({ error: "Add a photo first" });
  await run("UPDATE inspiration SET img=?, alt=?, active=? WHERE id=?", [s.img, String(s.alt || "").slice(0, 200), !!s.active, cur.id]);
  await swapImage(cur.img, s.img, `inspiration:${cur.id}`);
  res.json((await allInspo()).find((x) => x.id === cur.id));
});

inspiration.delete("/:id", async (req, res) => {
  const { rows } = isId(req.params.id) ? await run("DELETE FROM inspiration WHERE id = ? RETURNING img", [Number(req.params.id)]) : { rows: [] };
  if (!rows.length) return res.status(404).json({ error: "Photo not found" });
  await releaseImage(rows[0].img);
  res.status(204).end();
});

/* ---------------- settings ---------------- */
export const SETTING_KEYS = ["brand", "heroTitle", "phone", "whatsapp", "email", "dealerEmail", "address", "hours", "instagram", "facebook", "youtube", "linkedin", "dealersPage",
  // website search bar: rotating "Search for …" words and the Popular chips, one per line
  "searchWords", "searchPopular"];

settings.get("/", async (req, res) => res.json(await getSettings()));

settings.put("/", async (req, res) => {
  const b = req.body || {};
  await tx(async (c) => {
    for (const k of SETTING_KEYS.filter((k) => k in b))
      await run("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [k, String(b[k] ?? "").slice(0, 2000)], c);
  });
  res.json(await getSettings());
});
