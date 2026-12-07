/* Live updates (Server-Sent Events), with no page refreshes anywhere.

   - Admin tabs keep GET /api/events open (signed in). They get `lead` events (new enquiries,
     teammates' edits) and `change` events ({topics: ["products", …]}) when anyone edits content.
   - Website visitors keep GET /api/public/live open (no sign-in). They get `content` events when
     products, categories, hero slides, settings or dealers change, and then refetch the catalogue.

   Clients live in memory, so run the API as one instance (the normal setup). */
import { Router } from "express";
import { issueTicket } from "./auth.js";

const admins = new Set();
const visitors = new Set();
const listeners = [];

const send = (set, type, data) => {
  const msg = `event: ${type}\ndata: ${JSON.stringify({ ...data, at: Date.now() })}\n\n`;
  for (const res of set) res.write(msg);
};

/* For admin tabs only (leads hold personal details, so they never go to the website). */
export const emit = (type, data = {}) => send(admins, type, data);

/* Topics the public website shows. Others (users, media, leads) stay admin-only. */
const PUBLIC = new Set(["products", "categories", "slides", "settings", "dealers", "inspiration"]);

/* Something was created/edited/deleted: tell admins, and visitors if the website shows it. */
export function changed(topics, by) {
  topics = [].concat(topics);
  send(admins, "change", { topics, by });
  const pub = topics.filter((t) => PUBLIC.has(t));
  if (pub.length) {
    listeners.forEach((fn) => fn(pub));
    send(visitors, "content", { topics: pub });
  }
}
/* Run fn(topics) whenever public content changes (e.g. to drop a cache). */
export const onPublicChange = (fn) => listeners.push(fn);

/* Express middleware: after a successful POST/PUT/PATCH/DELETE on this router, announce it. */
export const track = (...topics) => (req, res, next) => {
  if (req.method !== "GET") res.on("finish", () => res.statusCode < 400 && changed(topics, req.user?.id));
  next();
};

function stream(set, hello) {
  return (req, res) => {
    res.set({
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no", // stop nginx-style proxies from holding messages back
    });
    res.flushHeaders();
    res.write("retry: 3000\n\n"); // browser reconnects 3 s after a drop
    res.write(`event: hello\ndata: ${JSON.stringify(hello(req))}\n\n`);
    set.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000); // keeps idle connections open through proxies
    req.on("close", () => { clearInterval(ping); set.delete(res); });
  };
}

/* GET /api/events?ticket=… (mounted behind requireAuth). Get a ticket first: POST /api/events/ticket */
const r = Router();
r.post("/ticket", (req, res) => { res.set("Cache-Control", "no-store"); res.json({ ticket: issueTicket(req.user.id) }); });
r.get("/", stream(admins, (req) => ({ user: req.user.id })));
export default r;

/* GET /api/public/live */
export const publicLive = stream(visitors, () => ({ ok: true }));
export const liveCounts = () => ({ admins: admins.size, visitors: visitors.size });
