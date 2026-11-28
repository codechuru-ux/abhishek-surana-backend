# Abhishek Surana, IAS — API

Express + MongoDB + Cloudinary API that powers the whole website and its Super Admin panel.
MongoDB holds all content; Cloudinary holds every uploaded image (MongoDB stores only its URL and
public id).

- **API contract:** [docs/API.md](docs/API.md): every endpoint, field, status code, cookie and upload rule.
- **Frontend prompts:** [docs/FRONTEND_PROMPT.md](docs/FRONTEND_PROMPT.md) (round 1), [docs/FRONTEND_PROMPT_2.md](docs/FRONTEND_PROMPT_2.md) (round 2)

## Run

```bash
npm install
cp .env.example .env      # then fill in MongoDB, Cloudinary, SESSION_SECRET, ADMIN_*
npm run dev               # http://localhost:5000/api/health
npm start                 # production
npm test                  # 100+ tests on an in-memory MongoDB; Cloudinary is mocked
npm run lint
npm run test:cloudinary   # REAL uploads to the Cloudinary account in .env (test folder, cleaned up)
npm run db:indexes        # create missing indexes (the server also does this on start)
npm run seed:admin        # create the admin from ADMIN_EMAIL / ADMIN_PASSWORD
npm run seed:admin -- --reset-password   # lost password: set it to ADMIN_PASSWORD, sign out everywhere
```

## What it stores

| Collection | Content |
|---|---|
| `posts` | My Blog: Updates and Articles (title, description, optional image and link, views, reaction totals) |
| `postreactions`, `postviews` | One reaction per anonymous visitor per post; view de-duplication window |
| `districts` | Postings (state always Rajasthan, at most one current) |
| `photos`, `initiatives` | Each belongs to one district; deleted with it |
| `settings` | Website theme (`light` / `dark`) |
| `admins`, `adminsessions` | Super Admin (bcrypt) and server-side sessions |
| `assetcleanups` | Cloudinary deletions that failed and are retried in the background |

## Cloudinary

- `CLOUDINARY_CLOUD_NAME` is the dashboard's **Cloud name** (no spaces), not the account name.
- The API key must be allowed to **upload (create)** and **delete (destroy)** images. A read-only key gives
  `403 Request forbidden due to missing permissions` and every upload answers 503 `UPLOAD_NOT_CONFIGURED`.
- `GET /api/health` shows `imageStorage`; the server log names the exact Cloudinary error.

## Security

- Admin auth is an HttpOnly session cookie, plus a per-session CSRF token (`X-CSRF-Token`) and an
  Origin check on every change. Sessions are stored server side (hash only) and expire after
  `SESSION_TTL_HOURS`.
- Passwords are bcrypt-hashed (cost 12). Changing the password signs out every other session.
- Login is rate limited (10 failures per 15 minutes per IP); reactions and views are limited too.
- Uploads go through the server: one image of at most `MAX_IMAGE_MB`, with the type checked from
  the file's bytes. Validation uses zod on every body and query; the query parser is flat, so no
  `$` operators reach MongoDB.

## Production environment

- `SESSION_SECRET`: at least 32 random characters (`openssl rand -hex 48`). `JWT_SECRET` is still
  read if it is not set.
- `FRONTEND_URL`: the website origin(s), comma separated.
- `COOKIE_SAMESITE`: leave unset. Cross-site deployments (Vercel website + Render API) then get a
  `SameSite=None; Secure; Partitioned` cookie automatically; `GET /api/health` shows `adminCookie`.
- `TRUST_PROXY`: not used on Render, where proxies are recognised by address; required elsewhere
  (`0` for none, `1` for a single reverse proxy).
- First admin: set `ADMIN_EMAIL` / `ADMIN_PASSWORD`. The account is created on start only while no
  admin exists, and is never recreated or overwritten afterwards.
- On start the server creates any missing index (it never drops one). The unique indexes enforce
  unique emails and slugs and a single current posting.
- Transactions are used when MongoDB is a replica set (Atlas always is). On a standalone server
  the same operations run in a safe order instead.
