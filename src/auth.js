import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { one } from "./db.js";

const SECRET = process.env.JWT_SECRET || (() => {
  const s = crypto.randomBytes(32).toString("hex");
  console.warn("[auth] JWT_SECRET not set: using a random one (sessions reset on restart).");
  return s;
})();
if (process.env.NODE_ENV === "production" && (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32 || process.env.JWT_SECRET === "change-me")) {
  throw new Error("Set JWT_SECRET to a long random value (32+ characters) before running in production.");
}
const TTL = process.env.JWT_TTL || "7d";

export function hashPassword(pw) {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 64);
  return `scrypt$${salt.toString("hex")}$${key.toString("hex")}`;
}

export function verifyPassword(pw, stored) {
  const [alg, saltHex, keyHex] = String(stored).split("$");
  if (alg !== "scrypt" || !saltHex || !keyHex) return false;
  const key = Buffer.from(keyHex, "hex");
  const test = crypto.scryptSync(pw, Buffer.from(saltHex, "hex"), key.length);
  return crypto.timingSafeEqual(key, test);
}

export const publicUser = (u) => u && ({ id: u.id, name: u.name, email: u.email, role: u.role, active: !!u.active, created_at: u.created_at });

export const signToken = (u) => jwt.sign({ sub: u.id, v: u.token_version || 0 }, SECRET, { expiresIn: TTL, algorithm: "HS256" });

/* Same work as a real check when the email doesn't exist, so response times don't reveal which emails have accounts. */
const DUMMY = hashPassword(crypto.randomBytes(16).toString("hex"));
export const burnPasswordCheck = (pw) => verifyPassword(String(pw), DUMMY);

/* One-time tickets for the live-updates stream. EventSource can't send an Authorization header, and a
   long-lived token in a URL can end up in logs, so the panel trades its token for a 60-second, single-use ticket. */
const tickets = new Map();
export function issueTicket(userId) {
  const t = crypto.randomBytes(24).toString("hex");
  tickets.set(t, { userId, exp: Date.now() + 60_000 });
  return t;
}
function useTicket(t) {
  const hit = tickets.get(t);
  tickets.delete(t);
  return hit && hit.exp > Date.now() ? hit.userId : null;
}
setInterval(() => { const now = Date.now(); for (const [k, v] of tickets) if (v.exp < now) tickets.delete(k); }, 60_000).unref();

export async function requireAuth(req, res, next) {
  const h = req.get("authorization") || "";
  let sub, v;
  if (h.startsWith("Bearer ")) {
    try { ({ sub, v = 0 } = jwt.verify(h.slice(7), SECRET, { algorithms: ["HS256"] })); }
    catch { return res.status(401).json({ error: "Your session has expired. Please sign in again." }); }
  } else if (req.baseUrl === "/api/events" && req.query.ticket) {
    sub = useTicket(String(req.query.ticket));
    if (!sub) return res.status(401).json({ error: "Invalid or expired ticket" });
  } else return res.status(401).json({ error: "Please sign in" });
  let hit = seen.get(sub);
  if (!hit || Date.now() - hit.t > 60_000) {
    const u = await one("SELECT * FROM users WHERE id = ?", [sub]);
    hit = { u: u && u.active ? publicUser(u) : null, v: u?.token_version || 0, t: Date.now() };
    seen.set(sub, hit);
  }
  if (!hit.u) return res.status(401).json({ error: "Account not found or disabled" });
  if (v !== undefined && v !== hit.v) return res.status(401).json({ error: "Your password was changed. Please sign in again." });
  req.user = hit.u;
  next();
}

/* Signed-in users, cached for a minute so every request doesn't cost a database round trip.
   Call forgetUser(id) whenever a user is edited, disabled or deleted. */
const seen = new Map();
export const forgetUser = (id) => (id == null ? seen.clear() : seen.delete(Number(id)));

export const requireAdmin = (req, res, next) =>
  req.user?.role === "admin" ? next() : res.status(403).json({ error: "Admins only" });
