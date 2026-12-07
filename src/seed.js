/* Seeds the database from the website's own catalogue (seed-data.json was generated
   from assets/js/data.js). Runs automatically on first start; `npm run seed` resets. */
import fs from "node:fs";
import crypto from "node:crypto";
import { pool, init, one, tx, insertMany } from "./db.js";
import { hashPassword } from "./auth.js";

const DATA = JSON.parse(fs.readFileSync(new URL("./seed-data.json", import.meta.url), "utf8"));

export async function seed({ reset = false, demo = true } = {}) {
  await init();
  if (reset) await pool.query("TRUNCATE lead_notes, leads, products, categories, settings, hero_slides, users RESTART IDENTITY CASCADE");
  if ((await one("SELECT COUNT(*) n FROM users")).n) return false;

  await tx(async (c) => {
    // No built-in password: without ADMIN_PASSWORD a random one is made and shown once in this console.
    let pass = process.env.ADMIN_PASSWORD;
    if (!pass || pass.length < 8) {
      pass = crypto.randomBytes(9).toString("base64url");
      console.warn(`[seed] ADMIN_PASSWORD not set (or under 8 characters). First sign-in password: ${pass}  (change it in Team after signing in)`);
    }
    const users = [[process.env.ADMIN_NAME || "Admin", process.env.ADMIN_EMAIL || "admin@ariuss.test", hashPassword(pass), "admin"]];
    if (demo) for (const n of ["Simran", "Rohit", "Harpreet"]) users.push([n, `${n.toLowerCase()}@ariuss.test`, hashPassword(pass), "staff"]);
    const staff = (await insertMany(c, "users", ["name", "email", "password_hash", "role"], users, "id")).map((r) => r.id);

    await insertMany(c, "categories", ["key", "name", "short", "tagline", "intro", "hero", "tile", "specs", "filter_key", "filter_label", "sort"],
      DATA.categories.map((x) => [x.key, x.name, x.short, x.tagline, x.intro, x.hero, x.tile, JSON.stringify(x.specs), x.filterKey, x.filterLabel, x.sort]));

    await insertMany(c, "products", ["id", "cat", "series", "name", "code", "type", "material", "size", "img", "badge", "finishes", "features", "desc", "sort"],
      DATA.products.map((p, i) => [p.id, p.cat, p.series ?? null, p.name, p.code ?? null, p.type ?? null, p.material ?? null, p.size ?? null, p.img ?? null,
        p.badge || "", JSON.stringify(p.finishes || []), JSON.stringify(p.features || []), p.desc || "", i]));

    await insertMany(c, "settings", ["key", "value"], [...Object.entries(DATA.config).map(([k, v]) => [k, String(v)]), ["heroTitle", DATA.heroTitle]]);
    await insertMany(c, "hero_slides", ["video", "poster", "alt", "sort"], DATA.slides.map((s, i) => [s.video, s.poster, s.alt, i]));

    if (demo) await demoLeads(c, staff);
  });
  return true;
}

/* A few weeks of believable sample leads so the dashboard has something to show. */
async function demoLeads(c, staff) {
  const names = ["Gurpreet Singh", "Anjali Sharma", "Rakesh Bansal", "Neha Goyal", "Manpreet Kaur", "Vikas Mittal", "Pooja Arora", "Harish Jindal", "Simranjeet Brar", "Deepak Garg", "Kiran Sethi", "Amandeep Sidhu", "Rajat Kapoor", "Sonia Gupta", "Jaspreet Gill", "Nitin Aggarwal", "Ritu Bhalla", "Sandeep Dhillon"];
  const cities = [["Bathinda", "Punjab"], ["Ludhiana", "Punjab"], ["Mohali", "Punjab"], ["Patiala", "Punjab"], ["Chandigarh", "Chandigarh"], ["Sirsa", "Haryana"], ["Hisar", "Haryana"], ["Jaipur", "Rajasthan"], ["Sri Ganganagar", "Rajasthan"], ["Delhi", "Delhi"]];
  const msgs = ["Need a 36\" PVC vanity with basin for a new flat.", "Looking for an LED mirror cabinet with anti-fog, price please.", "Want a complete CP set in matte black for 3 bathrooms.", "Builder project of 24 flats: need bulk pricing on vanities.", "Do you have walnut finish vanities in stock?", "Please call me about the Lumen mirror cabinet.", "Interested in your showroom visit this weekend.", "Need wall-mounted mixer and rain shower, chrome."];
  const products = DATA.products.map((p) => p.name);
  const sizes = ["Under 400 sq ft", "400 – 700 sq ft", "700 – 1,200 sq ft", "1,200+ sq ft", "Not yet"];
  const stages = ["apply", "call", "site_visit", "agreement", "build", "launch"];
  const statuses = ["new", "new", "new", "contacted", "contacted", "quoted", "won", "lost"];
  const noteText = ["Called, will visit showroom on Saturday.", "Sent catalogue on WhatsApp.", "Shared quote for 2 vanities + mirror.", "Asked to call back after Diwali.", "Site measurements pending."];
  let s = 7;
  const rnd = () => ((s = (s * 9301 + 49297) % 233280) / 233280);
  const pick = (a) => a[Math.floor(rnd() * a.length)];
  const iso = (d) => d.toISOString().slice(0, 19).replace("T", " ");

  const rows = [], notes = [];
  for (let i = 0; i < 46; i++) {
    const src = i % 7 === 0 ? "franchise" : i % 3 === 0 ? "contact" : "enquiry";
    const name = pick(names), [city, state] = pick(cities);
    const created = new Date(Date.now() - Math.floor(rnd() * 34 * 864e5) - Math.floor(rnd() * 8 * 36e5));
    const status = i < 6 ? "new" : pick(statuses);
    const assigned = status === "new" && rnd() < 0.5 ? null : pick(staff);
    let follow = null;
    if (assigned && !["won", "lost"].includes(status)) {
      const f = new Date(); f.setDate(f.getDate() + Math.floor(rnd() * 4) - (rnd() < 0.3 ? 1 : 0));
      f.setHours(10 + Math.floor(rnd() * 8), rnd() < 0.5 ? 0 : 30, 0, 0);
      follow = iso(f);
    }
    rows.push([src, name, `9${String(Math.floor(rnd() * 1e9)).padStart(9, "0")}`, `${name.split(" ")[0].toLowerCase()}${i}@example.com`,
      city, state, src === "enquiry" ? String(151001 + Math.floor(rnd() * 900)) : null,
      src === "franchise" ? "Interested in an Ariuss franchise outlet." : pick(msgs),
      src === "contact" ? pick(["Product enquiry", "Dealer / bulk order", "Service & warranty", "Showroom visit"]) : null,
      src === "enquiry" && rnd() < 0.6 ? pick(products) : null,
      src === "franchise" ? pick(sizes) : null,
      status, src === "franchise" ? (status === "new" ? "apply" : pick(stages.slice(1))) : null, assigned, follow, iso(created), iso(created)]);
    notes.push(assigned && rnd() < 0.6 ? [assigned, pick(noteText), iso(new Date(created.getTime() + 36e5 * 5))] : null);
  }
  const ids = await insertMany(c, "leads", ["source", "name", "phone", "email", "city", "state", "pincode", "message", "topic", "product", "shop_size", "status", "stage", "assigned_to", "follow_up_at", "created_at", "updated_at"], rows, "id");
  await insertMany(c, "lead_notes", ["lead_id", "user_id", "body", "created_at"], notes.map((n, i) => n && [ids[i].id, ...n]).filter(Boolean));
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("src/seed.js")) {
  const reset = process.argv.includes("--reset");
  seed({ reset, demo: !process.argv.includes("--no-demo") })
    .then((done) => console.log(done ? "Seeded." : "Already seeded (use --reset)."))
    .catch((e) => { console.error(e); process.exitCode = 1; })
    .finally(() => pool.end());
}
