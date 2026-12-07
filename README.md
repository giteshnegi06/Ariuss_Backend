# Ariuss API

Express + PostgreSQL (hosted on [Neon](https://neon.tech)). It holds the website's leads, franchise applications, products, categories, hero slides and contact settings, and serves the admin panel (`../ariuss-admin`).

**Swagger docs:** http://localhost:4000/api/docs. The raw spec is at `/api/openapi.json`.

## Run

Needs Node 20.6 or newer and a Postgres database. The connection string goes in `DATABASE_URL` in `.env`.

```bash
cd ariuss-backend
npm install
cp .env.example .env      # then set DATABASE_URL, JWT_SECRET, and change the admin login
npm run dev               # http://localhost:4000, restarts on file changes
```

On first start, the tables are created and filled with:
- the site's real catalogue (`src/seed-data.json`, generated from `assets/js/data.js`)
- the contact settings and the 3 hero videos
- the admin from `.env` (`ADMIN_EMAIL` / `ADMIN_PASSWORD`)
- 3 demo staff and about 45 sample leads, so the dashboard isn't empty

To wipe the database and seed it again, run `npm run seed`. Add `-- --no-demo` to skip the sample staff and leads before going live.

## Endpoints (summary)

| | |
|---|---|
| `POST /api/public/leads` | Website forms: enquiry, contact, franchise. No auth; rate limited per IP; has a honeypot field. |
| `GET /api/public/catalog` | Settings, categories, published products and hero slides, in the shape of `data.js`. |
| `POST /api/auth/login` | Returns a JWT. Send it as `Authorization: Bearer …`. |
| `GET /api/dashboard?tz=330` | Stats, a 14-day series, today's follow-ups, next up, recent leads. |
| `/api/leads` | List/filter/search, export CSV, get, patch (status, stage, owner, follow-up), delete, notes. |
| `/api/products` | CRUD and publish toggle. |
| `/api/categories` | List, create, edit (copy, filter choices, photos) and delete. A category with products can't be deleted. |
| `/api/media` | Photo upload (`multipart/form-data`, field `file`), list, and delete of unused uploads. |
| `/api/hero-slides`, `/api/settings` | Site content. |
| `/api/users` | Team. Only admins can add, edit or remove members. |

## Photos

The admin uploads photos from their device; nobody pastes image links. Each upload is:

1. shrunk in the browser first if it's a large phone photo (max 2400 px), so uploading is quick
2. auto-rotated, then saved as WebP at 480, 960 and 1600 px wide (usually 90%+ smaller than the original)
3. stored in the Neon bucket `ariuss-media` with a one-year `immutable` cache header
4. recorded in the `media` table: URLs of every size, width/height, and a tiny blurred preview

Products and categories store the largest URL. API responses include `image` (products) and `heroImage` / `tileImage` (categories) with `srcset`, `width`, `height` and `blur`, so the website can load the right size, avoid layout shift, and show the blur while the photo loads.

When a photo is replaced, or its product/category/slide is deleted, the old files are removed from the bucket. Uploads from a form that was cancelled are removed too.

Storage settings are the `AWS_*` and `S3_BUCKET` values in `.env` (see `.env.example`).

## Connect the website

Set `apiBase` in `CONFIG`, in `assets/js/data.js` (static site) and in `ariuss-next/lib/data.js` (Next.js copy), to this API's URL, for example `https://api.ariuss.in`. The forms will then POST to `/api/public/leads`, and new leads appear in the admin panel. Add the site's URL to `CORS_ORIGINS`.

## Deploy

The data lives in Neon, so any Node host works: Railway, Render, Fly.io, or a VPS. Pick a region close to the database (Neon here is AWS us-east-2), because every query is a network round trip. Set `DATABASE_URL`, `JWT_SECRET`, `CORS_ORIGINS`, `ADMIN_*` and the storage keys (`AWS_*`, `S3_BUCKET`). Never commit `.env`.
