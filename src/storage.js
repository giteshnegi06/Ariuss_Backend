/* Neon Object Storage (S3-compatible). Product photos live in a public_read bucket so the
   website loads them straight from storage; the database keeps their URLs and sizes. */
import { S3Client, PutObjectCommand, DeleteObjectsCommand } from "@aws-sdk/client-s3";

const env = process.env;
const endpoint = env.AWS_ENDPOINT_URL_S3;
export const BUCKET = env.S3_BUCKET || "ariuss-media";
export const storageReady = !!(endpoint && env.AWS_ACCESS_KEY_ID && env.AWS_SECRET_ACCESS_KEY);
if (!storageReady) console.warn("[storage] Not configured: set AWS_ENDPOINT_URL_S3, AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY in .env to enable image uploads.");

const s3 = storageReady
  ? new S3Client({
      region: env.AWS_REGION || "us-east-2",
      endpoint,
      credentials: { accessKeyId: env.AWS_ACCESS_KEY_ID, secretAccessKey: env.AWS_SECRET_ACCESS_KEY },
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
    })
  : null;

/* Public address of an object. MEDIA_BASE_URL lets you put a CDN in front of the bucket later. */
export const PUBLIC_BASE = (env.MEDIA_BASE_URL || `${endpoint}/${BUCKET}`).replace(/\/$/, "");
export const publicUrl = (key) => `${PUBLIC_BASE}/${key}`;

export const putObject = (key, body, contentType) =>
  s3.send(new PutObjectCommand({
    Bucket: BUCKET, Key: key, Body: body, ContentType: contentType,
    CacheControl: "public, max-age=31536000, immutable", // file names are unique, so browsers can keep them forever
  }));

/* Delete objects by their public URLs. Best effort: a failed cleanup never blocks the user. */
export async function deleteUrls(urls) {
  if (!s3) return;
  const keys = [...new Set(urls)].filter((u) => typeof u === "string" && u.startsWith(`${PUBLIC_BASE}/`)).map((u) => u.slice(PUBLIC_BASE.length + 1));
  if (!keys.length) return;
  try { await s3.send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys.map((Key) => ({ Key })), Quiet: true } })); }
  catch (e) { console.warn("[storage] cleanup failed:", e.message); }
}
