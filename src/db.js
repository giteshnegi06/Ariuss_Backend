/* PostgreSQL (Neon) via node-postgres. Set DATABASE_URL in .env. */
import net from "node:net";
import pg from "pg";

// Node tries each DNS address for only 250 ms by default; far-away hosts (Neon us-east from India) need longer.
net.setDefaultAutoSelectFamilyAttemptTimeout(2500);

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env and add your Postgres/Neon connection string.");
  process.exit(1);
}

pg.types.setTypeParser(20, Number); // COUNT(*) etc. come back as numbers, not strings
pg.types.setTypeParser(1114, (s) => s); // timestamp (UTC, no zone) stays "YYYY-MM-DD HH:MM:SS"

export const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 12, idleTimeoutMillis: 10 * 60_000, connectionTimeoutMillis: 20_000, keepAlive: true });

/* Open a few connections up front: a fresh TLS connection to Neon costs several round trips. */
export const warm = (n = 12) => Promise.all(Array.from({ length: n }, () => pool.query("SELECT 1"))).catch(() => {});
pool.on("error", (e) => console.error("[db] idle client error:", e.message));

/* Queries are written with `?` placeholders; they're numbered ($1, $2…) here. */
const num = (sql) => { let i = 0; return sql.replace(/\?/g, () => `$${++i}`); };
export const q = async (sql, params = [], c = pool) => (await c.query(num(sql), params)).rows;
export const one = async (sql, params, c) => (await q(sql, params, c))[0];
export const run = async (sql, params = [], c = pool) => { const r = await c.query(num(sql), params); return { changes: r.rowCount, rows: r.rows }; };

export async function tx(fn) {
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    const out = await fn(c);
    await c.query("COMMIT");
    return out;
  } catch (e) {
    await c.query("ROLLBACK").catch(() => {});
    throw e;
  } finally {
    c.release();
  }
}

/* Multi-row insert: one round trip instead of one per row. */
export async function insertMany(c, table, cols, rows, returning = "") {
  if (!rows.length) return [];
  const params = [];
  const values = rows.map((r) => `(${r.map((v) => (params.push(v), `$${params.length}`)).join(", ")})`).join(", ");
  const quoted = cols.map((k) => (k === "desc" ? '"desc"' : k)).join(", ");
  return (await c.query(`INSERT INTO ${table} (${quoted}) VALUES ${values}${returning ? ` RETURNING ${returning}` : ""}`, params)).rows;
}

export const NOW = "(now() AT TIME ZONE 'utc')";

export async function init() {
  await pool.query(`
CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','staff')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP(0) NOT NULL DEFAULT ${NOW}
);
CREATE UNIQUE INDEX IF NOT EXISTS users_email ON users (lower(email));
CREATE TABLE IF NOT EXISTS categories (
  key TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  short TEXT, tagline TEXT, intro TEXT, hero TEXT, tile TEXT,
  specs TEXT NOT NULL DEFAULT '[]',
  filter_key TEXT, filter_label TEXT,
  sort INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY,
  cat TEXT NOT NULL REFERENCES categories(key) ON UPDATE CASCADE,
  series TEXT, name TEXT NOT NULL, code TEXT,
  type TEXT, material TEXT, size TEXT, img TEXT, badge TEXT DEFAULT '',
  finishes TEXT NOT NULL DEFAULT '[]',
  features TEXT NOT NULL DEFAULT '[]',
  "desc" TEXT DEFAULT '',
  published BOOLEAN NOT NULL DEFAULT TRUE,
  sort INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMP(0) NOT NULL DEFAULT ${NOW},
  updated_at TIMESTAMP(0) NOT NULL DEFAULT ${NOW}
);
CREATE TABLE IF NOT EXISTS leads (
  id SERIAL PRIMARY KEY,
  source TEXT NOT NULL CHECK (source IN ('enquiry','contact','franchise')),
  name TEXT NOT NULL,
  phone TEXT, email TEXT, city TEXT, state TEXT, pincode TEXT,
  message TEXT, topic TEXT, product TEXT, shop_size TEXT, page TEXT,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','quoted','won','lost')),
  stage TEXT CHECK (stage IN ('apply','call','site_visit','agreement','build','launch')),
  assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
  follow_up_at TIMESTAMP(0),
  created_at TIMESTAMP(0) NOT NULL DEFAULT ${NOW},
  updated_at TIMESTAMP(0) NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS leads_created ON leads(created_at);
CREATE INDEX IF NOT EXISTS leads_follow ON leads(follow_up_at);
CREATE TABLE IF NOT EXISTS lead_notes (
  id SERIAL PRIMARY KEY,
  lead_id INTEGER NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  body TEXT NOT NULL,
  created_at TIMESTAMP(0) NOT NULL DEFAULT ${NOW}
);
CREATE INDEX IF NOT EXISTS lead_notes_lead ON lead_notes(lead_id);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);
CREATE TABLE IF NOT EXISTS hero_slides (
  id SERIAL PRIMARY KEY,
  video TEXT, poster TEXT NOT NULL, alt TEXT DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE IF NOT EXISTS media (
  id SERIAL PRIMARY KEY,
  url TEXT NOT NULL UNIQUE,          -- largest WebP; the one stored on products/categories
  srcset TEXT NOT NULL DEFAULT '{}', -- {"480": url, "960": url, "1600": url}
  width INTEGER, height INTEGER, bytes INTEGER,
  blur TEXT,                         -- tiny base64 preview shown while the photo loads
  original_name TEXT,
  used_by TEXT,                      -- "product:<id>" or "category:<key>:hero|tile"; NULL = not used yet
  uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP(0) NOT NULL DEFAULT ${NOW}
);
-- franchise outlets that are open ("Our Dealers")
CREATE TABLE IF NOT EXISTS dealers (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,                -- outlet / business name
  owner TEXT, phone TEXT, email TEXT,
  address TEXT, city TEXT, state TEXT, pincode TEXT,
  map_url TEXT,                      -- Google Maps link
  photo TEXT,                        -- uploaded storefront photo (media.url)
  opened_on TEXT,                    -- YYYY-MM-DD
  lead_id INTEGER REFERENCES leads(id) ON DELETE SET NULL, -- the franchise application it came from
  active BOOLEAN NOT NULL DEFAULT TRUE, -- shown on the website
  created_at TIMESTAMP(0) NOT NULL DEFAULT ${NOW},
  updated_at TIMESTAMP(0) NOT NULL DEFAULT ${NOW}
);
-- bumped when a password changes, so every older sign-in token stops working
ALTER TABLE users ADD COLUMN IF NOT EXISTS token_version INTEGER NOT NULL DEFAULT 0;
-- filter choices shown for products in a category (e.g. Faucets, Showers…)
ALTER TABLE categories ADD COLUMN IF NOT EXISTS options TEXT NOT NULL DEFAULT '[]';
UPDATE categories SET options = '["Faucets","Showers","Accessories"]' WHERE key = 'cp' AND options = '[]';
UPDATE categories SET options = '["PVC","Engineered Wood","HDHMR"]' WHERE key = 'vanity' AND options = '[]';
UPDATE categories SET options = '["Aluminium","PVC","Engineered Wood"]' WHERE key = 'mirror' AND options = '[]';
-- home page "Inspiration" gallery (Admin → Site → Home hero)
CREATE TABLE IF NOT EXISTS inspiration (
  id SERIAL PRIMARY KEY,
  img TEXT NOT NULL, alt TEXT DEFAULT '',
  sort INTEGER NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT TRUE
);
-- first run only: start with the photos the site already showed (a marker setting stops it coming back if all are deleted)
INSERT INTO inspiration (img, alt, sort)
SELECT * FROM (VALUES
  ('https://images.unsplash.com/photo-1564540583246-934409427776?auto=format&fit=crop&w=1400&q=72', 'Marble bathroom with round gold mirrors', 0),
  ('https://images.unsplash.com/photo-1600488999585-e4364713b90a?auto=format&fit=crop&w=900&q=72', 'Oak vanity with stone basin', 1),
  ('https://images.unsplash.com/photo-1576698483491-8c43f0862543?auto=format&fit=crop&w=900&q=72', 'Round mirror over a white basin', 2),
  ('https://images.unsplash.com/photo-1620626011761-996317b8d101?auto=format&fit=crop&w=900&q=72', 'Walk-in shower with dark tiles', 3),
  ('https://images.unsplash.com/photo-1625578324458-a106197ff141?auto=format&fit=crop&w=900&q=72', 'Bright bathroom with plants', 4)
) v(img, alt, sort)
WHERE NOT EXISTS (SELECT 1 FROM inspiration) AND NOT EXISTS (SELECT 1 FROM settings WHERE key = 'inspirationSeeded');
INSERT INTO settings (key, value) VALUES ('inspirationSeeded', '1') ON CONFLICT (key) DO NOTHING;`);
}

/* An image column joined with its media row: { url, srcset, width, height, blur } or null. */
export const imageOf = (url, r, p = "img") => (url ? (r[`${p}_srcset`]
  ? { url, srcset: JSON.parse(r[`${p}_srcset`]), width: r[`${p}_w`], height: r[`${p}_h`], blur: r[`${p}_blur`] }
  : { url, srcset: null, width: null, height: null, blur: null }) : null);
export const mediaJoin = (col, alias, p) =>
  `LEFT JOIN media ${alias} ON ${alias}.url = ${col}`;
export const mediaCols = (alias, p) => `${alias}.srcset AS ${p}_srcset, ${alias}.width AS ${p}_w, ${alias}.height AS ${p}_h, ${alias}.blur AS ${p}_blur`;

/* ---- row mappers: JSON columns out, booleans out ---- */
const J = (s, d = []) => { try { return JSON.parse(s); } catch { return d; } };

export const toProduct = (r) => r && ({
  id: r.id, cat: r.cat, series: r.series, name: r.name, code: r.code,
  type: r.type, material: r.material, size: r.size, img: r.img, badge: r.badge || "",
  finishes: J(r.finishes), features: J(r.features), desc: r.desc || "",
  image: imageOf(r.img, r),
  published: !!r.published, sort: r.sort, created_at: r.created_at, updated_at: r.updated_at,
});

export const toCategory = (r) => r && ({
  key: r.key, name: r.name, short: r.short, tagline: r.tagline, intro: r.intro,
  hero: r.hero, tile: r.tile, specs: J(r.specs), filterKey: r.filter_key, filterLabel: r.filter_label,
  options: J(r.options), sort: r.sort,
  heroImage: imageOf(r.hero, r, "hero"), tileImage: imageOf(r.tile, r, "tile"),
});

export const toDealer = (r) => r && ({
  id: r.id, name: r.name, owner: r.owner, phone: r.phone, email: r.email, address: r.address, city: r.city, state: r.state,
  pincode: r.pincode, map_url: r.map_url, photo: r.photo, photoImage: imageOf(r.photo, r, "photo"), opened_on: r.opened_on,
  lead_id: r.lead_id, active: !!r.active, created_at: r.created_at, updated_at: r.updated_at,
});
export const toSlide = (r) => r && ({ ...r, active: !!r.active });
export const toInspo = (r) => r && ({ id: r.id, img: r.img, alt: r.alt || "", sort: r.sort, active: !!r.active, image: imageOf(r.img, r) });

export const getSettings = async () => Object.fromEntries((await q("SELECT key, value FROM settings")).map((r) => [r.key, r.value]));

/* All timestamps are stored in UTC as "YYYY-MM-DD HH:MM:SS". `tz` = the viewer's offset from UTC
   in minutes (IST = 330) so "today" means the admin's today, not the server's. */
export const sqlTime = (d) => d.toISOString().slice(0, 19).replace("T", " ");
export function dayRange(tz = 0, shiftDays = 0) {
  const now = new Date(Date.now() + tz * 6e4);
  const start = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + shiftDays) - tz * 6e4;
  return [sqlTime(new Date(start)), sqlTime(new Date(start + 864e5))];
}
