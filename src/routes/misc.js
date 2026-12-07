import { Router } from "express";
import { q, one, run, dayRange, sqlTime } from "../db.js";
import { hashPassword, verifyPassword, publicUser, signToken, requireAuth, requireAdmin, forgetUser, burnPasswordCheck } from "../auth.js";
import { rateLimit } from "../security.js";

/* Password guessing: 10 tries per 15 minutes per IP, and 5 failed tries per account per 15 minutes. */
const loginByIp = rateLimit({ windowMs: 15 * 6e4, max: 10, message: "Too many sign-in attempts. Please wait 15 minutes and try again." });
const loginByEmail = rateLimit({ windowMs: 15 * 6e4, max: 5, key: (req) => `e:${String(req.body?.email || "").trim().toLowerCase()}`, message: "Too many sign-in attempts for this account. Please wait 15 minutes and try again." });
const strong = (pw) => String(pw || "").length >= 8;
import { STAGES } from "./leads.js";

const isId = (v) => /^\d+$/.test(String(v));

/* ---------------- auth ---------------- */
export const auth = Router();

auth.post("/login", loginByIp, loginByEmail, async (req, res) => {
  const { email, password } = req.body || {};
  if (typeof email !== "string" || typeof password !== "string" || !email || !password || password.length > 200)
    return res.status(400).json({ error: "email and password are required" });
  const u = await one("SELECT * FROM users WHERE lower(email) = lower(?)", [email.trim()]);
  const ok = u ? verifyPassword(password, u.password_hash) : burnPasswordCheck(password);
  if (!ok || !u.active) return res.status(401).json({ error: "Wrong email or password" });
  loginByEmail.clear(req);
  res.json({ token: signToken(u), user: publicUser(u) });
});

auth.get("/me", requireAuth, (req, res) => res.json(req.user));

auth.put("/password", requireAuth, async (req, res) => {
  const { current, next } = req.body || {};
  const u = await one("SELECT * FROM users WHERE id = ?", [req.user.id]);
  if (!verifyPassword(String(current || ""), u.password_hash)) return res.status(400).json({ error: "Current password is wrong" });
  if (!strong(next)) return res.status(400).json({ error: "New password must be at least 8 characters" });
  // signs out every other session; this one gets a fresh token
  const { rows } = await run("UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ? RETURNING *", [hashPassword(next), u.id]);
  forgetUser(u.id);
  res.json({ ok: true, token: signToken(rows[0]) });
});

/* ---------------- users (team) ---------------- */
export const users = Router();

users.get("/", async (req, res) => {
  const rows = await q(`SELECT u.*, (SELECT COUNT(*) FROM leads l WHERE l.assigned_to = u.id AND l.status NOT IN ('won','lost')) AS open_leads
    FROM users u ORDER BY u.role, u.name`);
  res.json(rows.map((u) => ({ ...publicUser(u), open_leads: u.open_leads })));
});

users.post("/", requireAdmin, async (req, res) => {
  const { name, email, password, role = "staff" } = req.body || {};
  if (!name || !email || String(password || "").length < 8) return res.status(400).json({ error: "name, email and a password of 8+ characters are required" });
  if (!["admin", "staff"].includes(role)) return res.status(400).json({ error: "role must be admin or staff" });
  if (await one("SELECT 1 FROM users WHERE lower(email) = lower(?)", [email])) return res.status(409).json({ error: "Email already in use" });
  const { rows } = await run("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?) RETURNING *", [name, email, hashPassword(password), role]);
  res.status(201).json(publicUser(rows[0]));
});

users.put("/:id", requireAdmin, async (req, res) => {
  const u = isId(req.params.id) && (await one("SELECT * FROM users WHERE id = ?", [Number(req.params.id)]));
  if (!u) return res.status(404).json({ error: "User not found" });
  const b = req.body || {};
  if (u.id === req.user.id && (b.role === "staff" || b.active === false)) return res.status(400).json({ error: "You can't demote or disable yourself" });
  if (b.password && String(b.password).length < 8) return res.status(400).json({ error: "Password must be at least 8 characters" });
  if (b.role && !["admin", "staff"].includes(b.role)) return res.status(400).json({ error: "role must be admin or staff" });
  // a new password from an admin signs that person out everywhere
  const { rows } = await run("UPDATE users SET name = ?, email = ?, role = ?, active = ?, password_hash = ?, token_version = token_version + ? WHERE id = ? RETURNING *", [
    b.name ?? u.name, b.email ?? u.email, b.role ?? u.role, !!(b.active ?? u.active),
    b.password ? hashPassword(b.password) : u.password_hash, b.password ? 1 : 0, u.id]);
  forgetUser(u.id);
  res.json(publicUser(rows[0]));
});

users.delete("/:id", requireAdmin, async (req, res) => {
  if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: "You can't delete yourself" });
  const out = isId(req.params.id) ? await run("DELETE FROM users WHERE id = ?", [Number(req.params.id)]) : { changes: 0 };
  forgetUser(req.params.id);
  out.changes ? res.status(204).end() : res.status(404).json({ error: "User not found" });
});

/* ---------------- dashboard ---------------- */
export const dashboard = Router();

dashboard.get("/", async (req, res) => {
  const tz = Number(req.query.tz) || 0;
  const [todayStart, todayEnd] = dayRange(tz);
  const days = Array.from({ length: 14 }, (_, i) => dayRange(tz, i - 13)); // oldest first
  const now = sqlTime(new Date());

  // Independent queries run in parallel: each one is a network round trip to the database.
  const [created, counts, prod, frStages, bySource, byStatus, topCities, team, followUps, nextUp, recent] = await Promise.all([
    q("SELECT created_at FROM leads WHERE created_at >= ?", [days[0][0]]),
    one(`SELECT
      COUNT(*) FILTER (WHERE status IN ('new','contacted','quoted')) AS open,
      COUNT(*) FILTER (WHERE status = 'new') AS new_n,
      COUNT(*) FILTER (WHERE assigned_to IS NULL AND status NOT IN ('won','lost')) AS unassigned,
      COUNT(*) FILTER (WHERE follow_up_at < ? AND status NOT IN ('won','lost')) AS overdue,
      COUNT(*) FILTER (WHERE source = 'franchise' AND status != 'lost') AS fr_total,
      COUNT(*) FILTER (WHERE status = 'won') AS won,
      COUNT(*) FILTER (WHERE status IN ('won','lost')) AS closed
      FROM leads`, [now]),
    one("SELECT COUNT(*) FILTER (WHERE published) AS live, COUNT(*) AS total FROM products"),
    q("SELECT COALESCE(stage, 'apply') stage, COUNT(*) count FROM leads WHERE source = 'franchise' AND status != 'lost' GROUP BY 1"),
    q("SELECT source, COUNT(*) count FROM leads WHERE created_at >= ? GROUP BY source", [dayRange(tz, -29)[0]]),
    q("SELECT status, COUNT(*) count FROM leads GROUP BY status"),
    q("SELECT city, COUNT(*) count FROM leads WHERE city IS NOT NULL AND city != '' GROUP BY city ORDER BY count DESC, city LIMIT 5"),
    q("SELECT id, name, role FROM users WHERE active ORDER BY role, name"),
    q(`SELECT l.id, l.name, l.source, l.status, l.stage, l.city, l.phone, l.follow_up_at, l.assigned_to, u.name AS assigned_name
      FROM leads l LEFT JOIN users u ON u.id = l.assigned_to
      WHERE l.follow_up_at >= ? AND l.follow_up_at < ? AND l.status NOT IN ('won','lost') ORDER BY l.follow_up_at`, [todayStart, todayEnd]),
    q(`SELECT l.id, l.name, l.source, l.status, l.city, l.phone, l.message, l.product, l.follow_up_at, u.name AS assigned_name
      FROM leads l LEFT JOIN users u ON u.id = l.assigned_to
      WHERE l.follow_up_at >= ? AND l.status NOT IN ('won','lost') ORDER BY l.follow_up_at LIMIT 4`, [now]),
    q(`SELECT l.id, l.name, l.source, l.status, l.city, l.product, l.topic, l.created_at, u.name AS assigned_name
      FROM leads l LEFT JOIN users u ON u.id = l.assigned_to ORDER BY l.created_at DESC, l.id DESC LIMIT 6`),
  ]);
  const { open, new_n: newN, unassigned, overdue, fr_total: frTotal, won, closed } = counts;
  const { live, total } = prod;

  const series = days.map(([a, b]) => ({ date: a, count: created.filter((r) => r.created_at >= a && r.created_at < b).length }));
  const week = series.slice(7).reduce((s, d) => s + d.count, 0);
  const prevWeek = series.slice(0, 7).reduce((s, d) => s + d.count, 0);

  res.json({
    leads: { week, prevWeek, today: series[13].count, series },
    open: { total: open, new: newN, unassigned, overdue },
    franchise: { total: frTotal, byStage: STAGES.map((s) => ({ stage: s, count: frStages.find((r) => r.stage === s)?.count || 0 })) },
    products: { live, total },
    conversion: { won, closed, rate: closed ? won / closed : 0 },
    bySource, byStatus, topCities,
    team: team.sort((a, b) => (a.role === b.role ? 0 : a.role === "staff" ? -1 : 1)),
    followUps, nextUp, recent,
  });
});
