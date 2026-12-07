/* Image uploads from the admin. Each photo is auto-rotated, resized to 3 widths and converted
   to WebP (much smaller than JPEG/PNG), then stored in the bucket. The database keeps a record
   (URLs, size, who uploaded it) and a tiny blurred preview that the site can show while loading. */
import { Router } from "express";
import crypto from "node:crypto";
import multer from "multer";
import sharp from "sharp";
import { one, q, run } from "../db.js";
import { storageReady, putObject, publicUrl, deleteUrls } from "../storage.js";

const r = Router();
export const WIDTHS = [480, 960, 1600];
const MAX_MB = 15;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_MB * 1024 * 1024, files: 1 },
  fileFilter: (req, file, cb) => cb(null, /^image\/(jpeg|png|webp|avif|gif|tiff|heic|heif)$/.test(file.mimetype)),
});

function receive(req, res, next) {
  upload.single("file")(req, res, (err) => {
    if (err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ error: `Image is larger than ${MAX_MB} MB` });
    if (err) return res.status(400).json({ error: err.message });
    if (!req.file) return res.status(400).json({ error: "Send one image (JPG, PNG, WebP or AVIF) in the `file` field" });
    next();
  });
}

export const toMedia = (m) => m && ({
  id: m.id, url: m.url, srcset: JSON.parse(m.srcset || "{}"), width: m.width, height: m.height,
  bytes: m.bytes, blur: m.blur, name: m.original_name, used_by: m.used_by, created_at: m.created_at,
});

r.post("/", receive, async (req, res) => {
  if (!storageReady) return res.status(503).json({ error: "Image storage isn't set up yet: add AWS_SECRET_ACCESS_KEY to ariuss-backend/.env and restart the API." });

  let meta;
  try { meta = await sharp(req.file.buffer, { failOn: "none" }).rotate().metadata(); }
  catch { return res.status(400).json({ error: "That file isn't an image we can read" }); }
  // after .rotate() the stored metadata is pre-rotation; swap for portrait photos taken sideways
  const turned = (meta.orientation || 1) >= 5;
  const srcW = turned ? meta.height : meta.width, srcH = turned ? meta.width : meta.height;
  if (!srcW || !srcH) return res.status(400).json({ error: "That file isn't an image we can read" });

  const id = crypto.randomUUID();
  const ym = new Date().toISOString().slice(0, 7);
  const widths = [...new Set(WIDTHS.map((w) => Math.min(w, srcW)))];
  const base = sharp(req.file.buffer, { failOn: "none" }).rotate();

  const [variants, blurBuf] = await Promise.all([
    Promise.all(widths.map(async (w) => ({ w, buf: await base.clone().resize({ width: w, withoutEnlargement: true }).webp({ quality: 78, effort: 4 }).toBuffer() }))),
    base.clone().resize({ width: 24 }).webp({ quality: 40 }).toBuffer(),
  ]);

  try {
    await Promise.all(variants.map((v) => putObject(`products/${ym}/${id}-${v.w}.webp`, v.buf, "image/webp")));
  } catch (e) {
    console.error("[storage] upload failed:", e.message);
    return res.status(502).json({ error: "Couldn't save the image to storage. Check the storage keys in .env." });
  }

  const srcset = Object.fromEntries(variants.map((v) => [v.w, publicUrl(`products/${ym}/${id}-${v.w}.webp`)]));
  const largest = variants[variants.length - 1];
  const row = await one(`INSERT INTO media (url, srcset, width, height, bytes, blur, original_name, uploaded_by)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING *`, [
    srcset[largest.w], JSON.stringify(srcset), largest.w, Math.round((srcH * largest.w) / srcW),
    variants.reduce((s, v) => s + v.buf.length, 0), `data:image/webp;base64,${blurBuf.toString("base64")}`,
    String(req.file.originalname || "").slice(0, 200), req.user.id]);
  res.status(201).json(toMedia(row));
});

r.get("/", async (req, res) => res.json((await q("SELECT * FROM media ORDER BY created_at DESC LIMIT 200")).map(toMedia)));

/* Remove an upload that was never used (e.g. the product form was cancelled). */
r.delete("/:id", async (req, res) => {
  if (!/^\d+$/.test(req.params.id)) return res.status(404).json({ error: "Image not found" });
  const m = await one("SELECT * FROM media WHERE id = ?", [Number(req.params.id)]);
  if (!m) return res.status(404).json({ error: "Image not found" });
  if (m.used_by) return res.status(409).json({ error: "This image is in use" });
  await run("DELETE FROM media WHERE id = ?", [m.id]);
  deleteUrls(Object.values(JSON.parse(m.srcset || "{}")));
  res.status(204).end();
});

/* Keep track of which product/category uses an uploaded image, and delete files that are
   no longer used when an image is replaced or its product/category is deleted. */
export async function useImage(url, owner) {
  if (url) await run("UPDATE media SET used_by = ? WHERE url = ?", [owner, url]);
}
export async function releaseImage(url) {
  if (!url) return;
  // only delete when nothing else still shows this photo
  const m = await one(`DELETE FROM media WHERE url = ? AND NOT EXISTS (
      SELECT 1 FROM products WHERE img = ? UNION ALL SELECT 1 FROM categories WHERE hero = ? OR tile = ?
      UNION ALL SELECT 1 FROM hero_slides WHERE poster = ? UNION ALL SELECT 1 FROM dealers WHERE photo = ?
      UNION ALL SELECT 1 FROM inspiration WHERE img = ?) RETURNING srcset`, [url, url, url, url, url, url, url]);
  if (m) deleteUrls(Object.values(JSON.parse(m.srcset || "{}")));
}
export async function swapImage(oldUrl, newUrl, owner) {
  if (oldUrl === newUrl) return;
  await useImage(newUrl, owner);
  await releaseImage(oldUrl);
}

export default r;
