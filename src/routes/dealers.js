/* "Our Dealers": franchise outlets that are open. The admin manages them; the website lists the active ones. */
import { Router } from "express";
import { q, one, run, toDealer, mediaJoin, mediaCols, NOW } from "../db.js";
import { swapImage, releaseImage, useImage } from "./media.js";

const r = Router();
export const DEALER_SQL = `SELECT d.*, ${mediaCols("m", "photo")} FROM dealers d ${mediaJoin("d.photo", "m")}`;
const get = async (id) => toDealer(await one(`${DEALER_SQL} WHERE d.id = ?`, [id]));
const isId = (v) => /^\d+$/.test(String(v));
const clip = (v, n = 200) => (v == null || String(v).trim() === "" ? null : String(v).trim().slice(0, n));

function fields(b) {
  const opened = clip(b.opened_on, 10);
  return {
    name: clip(b.name, 160), owner: clip(b.owner, 120), phone: clip(b.phone, 30), email: clip(b.email, 160),
    address: clip(b.address, 400), city: clip(b.city, 80), state: clip(b.state, 80), pincode: clip(b.pincode, 10),
    map_url: clip(b.map_url, 600), photo: clip(b.photo, 600),
    opened_on: opened && /^\d{4}-\d{2}-\d{2}$/.test(opened) ? opened : null,
    lead_id: isId(b.lead_id) ? Number(b.lead_id) : null, active: b.active !== false,
  };
}

r.get("/", async (req, res) => {
  const rows = await q(`${DEALER_SQL} ORDER BY d.active DESC, d.opened_on DESC NULLS LAST, d.name`);
  res.json(rows.map(toDealer));
});

r.get("/:id", async (req, res) => {
  const d = isId(req.params.id) && (await get(Number(req.params.id)));
  d ? res.json(d) : res.status(404).json({ error: "Dealer not found" });
});

r.post("/", async (req, res) => {
  const f = fields(req.body || {});
  if (!f.name || !f.city) return res.status(400).json({ error: "Outlet name and city are required" });
  const { rows } = await run(`INSERT INTO dealers (${Object.keys(f).join(", ")}) VALUES (${Object.keys(f).map(() => "?").join(", ")}) RETURNING id`, Object.values(f));
  const id = rows[0].id;
  await useImage(f.photo, `dealer:${id}`);
  res.status(201).json(await get(id));
});

async function update(req, res) {
  const cur = isId(req.params.id) && (await one("SELECT * FROM dealers WHERE id = ?", [Number(req.params.id)]));
  if (!cur) return res.status(404).json({ error: "Dealer not found" });
  const f = fields({ ...cur, ...req.body });
  if (!f.name || !f.city) return res.status(400).json({ error: "Outlet name and city are required" });
  await run(`UPDATE dealers SET ${Object.keys(f).map((k) => `${k} = ?`).join(", ")}, updated_at = ${NOW} WHERE id = ?`, [...Object.values(f), cur.id]);
  await swapImage(cur.photo, f.photo, `dealer:${cur.id}`);
  res.json(await get(cur.id));
}
r.put("/:id", update);
r.patch("/:id", update);

r.delete("/:id", async (req, res) => {
  const { rows } = isId(req.params.id) ? await run("DELETE FROM dealers WHERE id = ? RETURNING photo", [Number(req.params.id)]) : { rows: [] };
  if (!rows.length) return res.status(404).json({ error: "Dealer not found" });
  await releaseImage(rows[0].photo);
  res.status(204).end();
});

export default r;
