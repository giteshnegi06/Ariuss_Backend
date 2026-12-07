import express from "express";
import cors from "cors";
import swaggerUi from "swagger-ui-express";
import { requireAuth } from "./auth.js";
import { seed } from "./seed.js";
import { pool, warm } from "./db.js";
import spec from "./openapi.js";
import leads from "./routes/leads.js";
import publicApi from "./routes/public.js";
import { products, categories, slides, inspiration, settings } from "./routes/catalog.js";
import { auth, users, dashboard } from "./routes/misc.js";
import media from "./routes/media.js";
import events, { track } from "./events.js";
import { securityHeaders, isProd, connectionLimit, rateLimit } from "./security.js";
import dealers from "./routes/dealers.js";

try {
  if (await seed()) console.log("[db] First run: seeded catalogue, settings, team and sample leads.");
} catch (e) {
  console.error("[db] Could not connect to or set up the database:", e.message);
  process.exit(1);
}

const app = express();
app.set("trust proxy", 1);
app.disable("x-powered-by");
app.use(securityHeaders);

/* Only the website and admin panel may call the API from a browser. */
const origins = (process.env.CORS_ORIGINS || "").split(",").map((s) => s.trim()).filter(Boolean);
if (isProd && !origins.length) {
  console.error("[security] Set CORS_ORIGINS to the website and admin URLs before running in production.");
  process.exit(1);
}
app.use(cors(origins.length ? { origin: origins, maxAge: 600 } : {}));
app.use(express.json({ limit: "200kb" }));

app.get("/api/health", async (req, res) => {
  try { await pool.query("SELECT 1"); res.json({ ok: true, db: "up" }); }
  catch { res.status(503).json({ ok: false, db: "down" }); }
});
/* API docs are for developers only: off unless API_DOCS=on (never switch them on for the live server). */
if (process.env.API_DOCS === "on") {
  app.get("/api/openapi.json", (req, res) => res.json(spec));
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(spec, {
    customSiteTitle: "Ariuss API",
    swaggerOptions: { persistAuthorization: false, docExpansion: "list", tagsSorter: "alpha" },
  }));
}

app.use("/api/public", rateLimit({ windowMs: 60_000, max: 240 })); // generous for people, stops scrapers/floods
app.use("/api/public/live", connectionLimit(6)); // a visitor needs one; caps abuse
app.use("/api/events", connectionLimit(20));
app.use("/api/public", publicApi);
app.use("/api/auth", auth);
app.use("/api/dashboard", requireAuth, dashboard);
app.use("/api/leads", requireAuth, leads);
app.use("/api/products", requireAuth, track("products"), products);
app.use("/api/categories", requireAuth, track("categories"), categories);
app.use("/api/hero-slides", requireAuth, track("slides"), slides);
app.use("/api/inspiration", requireAuth, track("inspiration"), inspiration);
app.use("/api/settings", requireAuth, track("settings"), settings);
app.use("/api/users", requireAuth, track("users"), users);
app.use("/api/media", requireAuth, media);
app.use("/api/dealers", requireAuth, track("dealers"), dealers);
app.use("/api/events", requireAuth, events);

app.get("/", (req, res) => res.json({ ok: true, name: "Ariuss API" }));
app.use("/api", (req, res) => res.status(404).json({ error: "Not found" }));
app.use((err, req, res, next) => {
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "Invalid JSON body" });
  if (err.code === "23505") return res.status(409).json({ error: "Already exists" });
  if (err.code === "23503") return res.status(400).json({ error: "Refers to something that does not exist" });
  if (["22P02", "22007", "22008", "23514"].includes(err.code)) return res.status(400).json({ error: "Invalid value" });
  console.error(err);
  res.status(500).json({ error: "Server error" });
});

warm();
const port = Number(process.env.PORT) || 4000;
app.listen(port, () => console.log(`Ariuss API on http://localhost:${port}  ·  docs: http://localhost:${port}/api/docs`));
