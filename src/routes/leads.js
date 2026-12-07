import { Router } from "express";
import { q, one, run, dayRange, sqlTime, NOW } from "../db.js";
import { emit } from "../events.js";

const r = Router();
export const SOURCES = ["enquiry", "contact", "franchise"];
export const STATUSES = ["new", "contacted", "quoted", "won", "lost"];
export const STAGES = ["apply", "call", "site_visit", "agreement", "build", "launch"];

const SELECT = `SELECT l.*, u.name AS assigned_name,
  (SELECT COUNT(*) FROM lead_notes n WHERE n.lead_id = l.id) AS notes_count
  FROM leads l LEFT JOIN users u ON u.id = l.assigned_to`;

const idOk = (v) => /^\d+$/.test(String(v));

/* A lead with its notes (newest first) in a single round trip. */
const DETAIL = `SELECT l.*, u.name AS assigned_name,
  COALESCE((SELECT json_agg(x ORDER BY x.created_at DESC, x.id DESC) FROM (
    SELECT n.id, n.lead_id, n.user_id, n.body, to_char(n.created_at, 'YYYY-MM-DD HH24:MI:SS') AS created_at, nu.name AS user_name
    FROM lead_notes n LEFT JOIN users nu ON nu.id = n.user_id WHERE n.lead_id = l.id) x), '[]') AS notes
  FROM leads l LEFT JOIN users u ON u.id = l.assigned_to WHERE l.id = ?`;
export async function getLeadDetail(id) {
  if (!idOk(id)) return null;
  const lead = await one(DETAIL, [Number(id)]);
  if (lead) lead.notes_count = lead.notes.length;
  return lead;
}

/* GET /api/leads?source=&status=&stage=&assigned=&q=&from=&to=&due=today|overdue&page=&limit=&sort= */
r.get("/", async (req, res) => {
  const { source, status, stage, assigned, q: search, from, to, due } = req.query;
  const where = [], args = [];
  if (source) { where.push("l.source = ?"); args.push(source); }
  if (status) { const list = String(status).split(","); where.push(`l.status IN (${list.map(() => "?").join(",")})`); args.push(...list); }
  if (stage) { where.push("l.stage = ?"); args.push(stage); }
  if (assigned === "none") where.push("l.assigned_to IS NULL");
  else if (assigned && idOk(assigned)) { where.push("l.assigned_to = ?"); args.push(Number(assigned)); }
  if (search) {
    where.push("(l.name ILIKE ? OR l.phone ILIKE ? OR l.email ILIKE ? OR l.city ILIKE ? OR l.message ILIKE ? OR l.product ILIKE ?)");
    args.push(...Array(6).fill(`%${search}%`));
  }
  if (from) { where.push("l.created_at >= ?"); args.push(from); }
  if (to) { where.push("l.created_at < ?"); args.push(to); }
  if (due === "today") { where.push("l.follow_up_at >= ? AND l.follow_up_at < ? AND l.status NOT IN ('won','lost')"); args.push(...dayRange(Number(req.query.tz) || 0)); }
  if (due === "overdue") { where.push("l.follow_up_at < ? AND l.status NOT IN ('won','lost')"); args.push(sqlTime(new Date())); }
  const W = where.length ? ` WHERE ${where.join(" AND ")}` : "";

  const sorts = { newest: "l.created_at DESC, l.id DESC", oldest: "l.created_at ASC", follow_up: "l.follow_up_at IS NULL, l.follow_up_at ASC", name: "lower(l.name) ASC" };
  const order = sorts[req.query.sort] || sorts.newest;
  const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
  const page = Math.max(Number(req.query.page) || 1, 1);

  const [{ n: total }, items] = await Promise.all([
    one(`SELECT COUNT(*) n FROM leads l${W}`, args),
    q(`${SELECT}${W} ORDER BY ${order} LIMIT ? OFFSET ?`, [...args, limit, (page - 1) * limit]),
  ]);
  res.json({ items, total, page, limit });
});

r.get("/export.csv", async (req, res) => {
  const rows = await q(`${SELECT} ORDER BY l.created_at DESC`);
  const cols = ["id", "created_at", "source", "status", "stage", "name", "phone", "email", "city", "state", "pincode", "topic", "product", "shop_size", "message", "assigned_name", "follow_up_at"];
  const esc = (v) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  res.type("text/csv").attachment("ariuss-leads.csv").send([cols.join(","), ...rows.map((row) => cols.map((c) => esc(row[c])).join(","))].join("\n"));
});

r.get("/:id", async (req, res) => {
  const lead = await getLeadDetail(req.params.id);
  lead ? res.json(lead) : res.status(404).json({ error: "Lead not found" });
});

const EDITABLE = ["name", "phone", "email", "city", "state", "pincode", "message", "topic", "product", "shop_size", "status", "stage", "assigned_to", "follow_up_at"];

/* Returns the updated lead with its notes, so the admin doesn't need to fetch it again. */
r.patch("/:id", async (req, res) => {
  if (!idOk(req.params.id)) return res.status(404).json({ error: "Lead not found" });
  const id = Number(req.params.id);
  const b = req.body || {};
  if (b.status && !STATUSES.includes(b.status)) return res.status(400).json({ error: `status must be one of ${STATUSES.join(", ")}` });
  if (b.stage && !STAGES.includes(b.stage)) return res.status(400).json({ error: `stage must be one of ${STAGES.join(", ")}` });
  const keys = EDITABLE.filter((k) => k in b);
  if (keys.length) {
    const vals = keys.map((k) => (b[k] === "" ? null : b[k]));
    // One statement: read the old status/stage, update, and log status/stage changes as notes.
    const logStatus = !!b.status, logStage = !!b.stage;
    const { rows } = await run(`WITH o AS (SELECT id, status, stage FROM leads WHERE id = ?),
      u AS (UPDATE leads l SET ${keys.map((k) => `${k} = ?`).join(", ")}, updated_at = ${NOW} FROM o WHERE l.id = o.id
            RETURNING l.id, l.status, l.stage, o.status AS old_status, o.stage AS old_stage),
      n AS (INSERT INTO lead_notes (lead_id, user_id, body)
            SELECT id, ?::int, 'Status: ' || old_status || ' → ' || status FROM u WHERE ?::boolean AND status IS DISTINCT FROM old_status
            UNION ALL
            SELECT id, ?::int, 'Stage: ' || COALESCE(old_stage, '—') || ' → ' || stage FROM u WHERE ?::boolean AND stage IS DISTINCT FROM old_stage)
      SELECT id FROM u`, [id, ...vals, req.user.id, logStatus, req.user.id, logStage]);
    if (!rows.length) return res.status(404).json({ error: "Lead not found" });
  }
  const lead = await getLeadDetail(id);
  if (!lead) return res.status(404).json({ error: "Lead not found" });
  emit("lead", { action: "updated", id, by: req.user.id });
  res.json(lead);
});

r.delete("/:id", async (req, res) => {
  if (!idOk(req.params.id)) return res.status(404).json({ error: "Lead not found" });
  const out = await run("DELETE FROM leads WHERE id = ?", [Number(req.params.id)]);
  if (!out.changes) return res.status(404).json({ error: "Lead not found" });
  emit("lead", { action: "deleted", id: Number(req.params.id), by: req.user.id });
  res.status(204).end();
});

r.post("/:id/notes", async (req, res) => {
  const body = String(req.body?.body || "").trim();
  if (!body) return res.status(400).json({ error: "body is required" });
  if (!idOk(req.params.id)) return res.status(404).json({ error: "Lead not found" });
  // insert the note, bump the lead's updated_at and return the note with its author: one round trip
  const note = await one(`WITH ins AS (
      INSERT INTO lead_notes (lead_id, user_id, body) SELECT id, ?, ? FROM leads WHERE id = ? RETURNING *
    ), bump AS (UPDATE leads SET updated_at = ${NOW} WHERE id IN (SELECT lead_id FROM ins))
    SELECT ins.*, u.name AS user_name FROM ins LEFT JOIN users u ON u.id = ins.user_id`, [req.user.id, body, Number(req.params.id)]);
  if (!note) return res.status(404).json({ error: "Lead not found" });
  emit("lead", { action: "note", id: note.lead_id, by: req.user.id });
  res.status(201).json(note);
});

export default r;
