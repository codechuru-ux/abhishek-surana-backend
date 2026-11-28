# API contract

Base URL: `${VITE_API_URL}`, for example `http://localhost:5000/api` locally, or `/api` when the
website proxies `/api` to this server. Every path below is relative to that base. This document
describes the code in `src/routes/*.routes.js`; the tests in `tests/` exercise every route.

## 1. Conventions

### Response envelope

Success:

```json
{ "success": true, "message": "Posting created", "data": { } }
```

Lists add `meta`:

```json
{
  "success": true,
  "message": "Posts fetched",
  "data": [ ],
  "meta": { "page": 1, "limit": 20, "total": 42, "totalPages": 3 }
}
```

`totalPages` is at least 1, even for an empty list.

Error:

```json
{
  "success": false,
  "message": "Please correct the highlighted fields",
  "errors": [{ "field": "title", "message": "Title is required" }],
  "code": "UPLOAD_TIMEOUT"
}
```

`code` is present only on some errors (all upload errors, see section 3); it is a stable value to
branch on, while `message` is the text to show. No error ever contains a stack trace, a secret
or an internal exception message.

`errors` is always an array and may be empty. `field` is the form field name (`title`,
`description`, `image`, `district`, `name`, `link`, `newPassword`, …) or `""` for the whole form.

### Status codes

| Code | When |
|---|---|
| 200 | Read, update, delete, reaction, view |
| 201 | Created (POST of a post, posting, photo or initiative) |
| 400 | Unreadable request (bad JSON, malformed URL encoding) |
| 401 | Not signed in, session expired or ended, wrong login details (`"Invalid email or password."`) |
| 403 | CSRF token missing or wrong, or the request came from an origin that is not allowed |
| 404 | The record (or route) does not exist |
| 409 | Duplicate (a posting for that district already exists) |
| 413 | Image larger than `MAX_IMAGE_MB` (default 10 MB), or a text field over 64 KB |
| 415 | Not a JPEG, PNG, WebP, AVIF or GIF image (checked from the file's bytes, not its name) |
| 422 | Validation failed (missing or invalid fields, invalid id, invalid query parameter) |
| 429 | Rate limit reached |
| 500 | Unexpected server error (no internals in the message) |
| 502 | Cloudinary failed the upload or answered with something unusable; nothing was saved |
| 503 | The database is unreachable, or image uploads are not configured (`code: "UPLOAD_NOT_CONFIGURED"`) |
| 504 | The upload to Cloudinary timed out (`code: "UPLOAD_TIMEOUT"`); nothing was saved |

### Ids, slugs, timestamps

- `id`: MongoDB ObjectId as a 24-character hex string. An id that is not 24 hex characters gets a 422;
  a well-formed id that does not exist gets a 404.
- `slug`: lowercase, made once from the title or district name and never changed by an edit, so
  addresses keep working after a rename.
- Timestamps (`createdAt`, `updatedAt`, …) are stored in UTC and returned as ISO 8601 strings
  with milliseconds and `Z`, for example `2026-11-28T06:02:11.512Z`.

### Pagination and search

List endpoints accept `?page=` (from 1), `?limit=` and `?search=`.

- `page` and `limit` must be whole numbers within range, otherwise 422. Each endpoint lists its own
  default and maximum `limit`.
- `search` is trimmed, at most 100 characters, and matched case-insensitively as plain text
  anywhere in the **title** (or, for postings, the **district name**). It is not a regex, and an
  empty `search` means no filter.
- A parameter sent twice (`?search=a&search=b`) gets a 422.
- Lists are newest first (`createdAt` descending). Postings are the exception: the current posting
  comes first, then the most recently added.

### Image object

Every uploaded image is returned in this shape. The file itself is on Cloudinary; MongoDB stores
only this reference.

```json
{
  "url": "https://res.cloudinary.com/<cloud>/image/upload/v1732770000/personal-site/photos/abc123.jpg",
  "publicId": "personal-site/photos/abc123",
  "width": 1600,
  "height": 1067,
  "format": "jpg",
  "bytes": 245873,
  "uploadedAt": "2026-11-28T08:58:51.000Z"
}
```

`url` is Cloudinary's permanent `secure_url` (always https, never expiring) and `publicId` its
`public_id`. `width`, `height`, `format`, `bytes` and `uploadedAt` come from Cloudinary and may be
`null`. Use `url` for
display. To serve a resized version, insert a transformation after `/upload/`, for example
`/upload/f_auto,q_auto,w_800/`. Every image belongs to exactly one record and is deleted from
Cloudinary when that record drops it.

## 2. Authentication, cookies and CSRF

The admin session is an **HttpOnly cookie** set by the server.

- **Name:** `admin_session` in local development; `__Host-admin_session` in production or when
  `COOKIE_SAMESITE=none`, which also makes it `Secure`.
- **Attributes:** `Path=/`, `SameSite` from `COOKIE_SAMESITE` (default `Lax`), and a lifetime of
  `SESSION_TTL_HOURS` (default 168 hours = 7 days).
- **Server side:** the session is stored on the server (only a keyed hash of the cookie). Logout,
  a password change and expiry end it there, not only in the browser.
- **No client-side auth state:** JavaScript cannot read the cookie. The frontend must not store any
  token or "logged in" flag. Whether the admin is signed in is answered only by `GET /admin/me`.

Requests from the frontend must send cookies. With axios, use `withCredentials: true`; with
fetch, use `credentials: "include"`.

**CSRF.** Every `POST`, `PUT`, `PATCH` and `DELETE` under `/admin/*` (except `/admin/login`) must
send the header `X-CSRF-Token: <csrfToken>`.

- `csrfToken` is returned by `POST /admin/login` and `GET /admin/me`. Keep it in memory only (a
  module variable or React state) and fetch it again with `/admin/me` after a page load.
- It stays valid for the whole session.
- A missing or wrong token gets a 403 with the message `Your security token is missing or out of
  date. Reload the page.`

**Origin.** Changes coming from a browser `Origin` that is not in `FRONTEND_URL` are refused
with a 403.

**CORS.** Origins are listed in `FRONTEND_URL`, comma separated. Credentials are allowed.
Allowed methods are GET, POST, PUT, PATCH, DELETE and OPTIONS; allowed headers are `Content-Type`,
`X-CSRF-Token` and `X-Requested-With`.

**Production.** Proxy `/api` through the website (for example a Vercel rewrite to the backend)
and set `VITE_API_URL=/api` and `COOKIE_SAMESITE=lax`. The cookie is then first-party and works in
every browser. Without a proxy, set `COOKIE_SAMESITE=none` (HTTPS only); Safari may still block
the cookie.

### `POST /admin/login` (public)

- **Body (JSON):** `{ "email": "…", "password": "…" }`
- The email is trimmed and lowercased.
- **Rate limit:** 10 failed attempts per 15 minutes per IP (successful logins do not count).

**200**

```json
{
  "success": true,
  "message": "Signed in",
  "data": {
    "admin": {
      "id": "…",
      "name": "Abhishek Surana, IAS",
      "email": "…",
      "role": "super_admin",
      "status": "active",
      "passwordChangedAt": null
    },
    "csrfToken": "…"
  }
}
```

The response also sets the session cookie.

**Errors**

- 401 `Invalid email or password.` (the same message for a wrong email, a wrong password or a
  disabled account)
- 422 field errors (`email`: `Email is required` / `Enter a valid email address`; `password`:
  `Password is required`)
- 429 too many attempts
- 403 untrusted origin

### `GET /admin/me` (session)

- **200:** `data` is `{ admin, csrfToken }`, in the same shape as the login response.
- **401:** `Authentication required.` when not signed in, or when the session has expired or
  ended.

### `POST /admin/logout` (session + CSRF)

- **200:** `Signed out`. The session is deleted on the server and the cookie is cleared.
- Without a valid session it still answers 200 and clears the cookie.
- With a valid session but no CSRF token: 403, and the session is kept.

### `PATCH /admin/account/password` (session + CSRF)

**Body (JSON)**

```json
{ "currentPassword": "…", "newPassword": "…", "confirmPassword": "…" }
```

**New password rules:**

- 10–72 characters
- at least one letter, one number and one symbol
- no leading or trailing space
- different from the current password
- `confirmPassword` must equal `newPassword`

**200:** `data` is `{ "otherSessionsEnded": 2 }`. The password is stored as a bcrypt hash (cost
12). Every **other** session of the admin is ended; the session that made the change stays signed
in, and its CSRF token stays the same.

**Errors**

- 422 `currentPassword`: `The current password is incorrect`
- 422 `newPassword`: `Use at least 10 characters`, `Include at least one letter`, `Include at
  least one number`, `Include at least one symbol, like @ or #`, `The new password must be
  different from the current one`
- 422 `confirmPassword`: `The two new passwords do not match`

## 3. Uploads (multipart)

Create and edit endpoints for posts, postings, photos and initiatives accept
**`multipart/form-data`**.

- **File:** at most **one** file, in the field **`image`** (the same name for every content type).
- **Other fields:** plain text fields.
- **Booleans:** sent as the strings `"true"` / `"false"`.
- **Header:** do not set `Content-Type` yourself; the browser adds the boundary. With axios,
  pass a `FormData` object.
- **JSON:** an edit **without** a new image may instead be sent as JSON (`Content-Type:
  application/json`). A JSON key or text field named `image` is refused (422
  `UPLOAD_NOT_A_FILE`): a File object cannot travel in JSON.
- **Accepted files:** JPEG, PNG, WebP, AVIF or GIF up to `MAX_IMAGE_MB` (default 10 MB). The type
  is checked from the file's bytes, so a renamed file is refused.

**What the server does, in order:**

1. It checks the session and CSRF token, then reads the upload into memory (never onto disk).
2. It validates the file and the text fields.
3. It uploads the file to Cloudinary (`<CLOUDINARY_FOLDER>/posts|districts|photos|initiatives`)
   and **waits for Cloudinary to confirm that it is stored**.
4. It checks the answer: an https `secure_url` and a `public_id` inside the expected folder.
5. It saves the document with the image reference and responds with the saved document.

If step 5 fails, the new Cloudinary asset is deleted again. A response is a success only when
both Cloudinary and MongoDB succeeded.

**Upload errors.** Every one has `errors: [{ field: "image", … }]` and a `code`.

| Status | `code` | Meaning |
|---|---|---|
| 422 | `UPLOAD_EMPTY` | `The selected image file is empty.` |
| 422 | `UPLOAD_NOT_A_FILE` | `image` arrived as text or JSON, not as a file |
| 422 | `UPLOAD_INVALID_FORM` | File in another field (`Send the image in the "image" field.`), two files, too many fields |
| 415 | `UPLOAD_UNSUPPORTED_TYPE` | `Upload a JPEG, PNG, WebP, AVIF or GIF image.` |
| 413 | `UPLOAD_TOO_LARGE` | `The image is too large. The limit is 10 MB.` |
| 400 | `UPLOAD_UNREADABLE` | The multipart body was cut off or malformed |
| 422 | `UPLOAD_REJECTED` | Cloudinary could not decode the image (corrupt file) |
| 503 | `UPLOAD_NOT_CONFIGURED` | The server's Cloudinary settings are wrong or lack upload permission (the exact reason is in the server log) |
| 504 | `UPLOAD_TIMEOUT` | Cloudinary did not finish within 60 s |
| 502 | `UPLOAD_FAILED` | Any other Cloudinary failure |
| 502 | `UPLOAD_INVALID_RESPONSE` | Cloudinary answered without a usable https URL / public id |

Missing a required image (photos, initiatives) gives 422 on `image`: `Choose an image to upload`.

In every case nothing is created or changed, and on an edit the existing image is kept.

- **Upload progress:** comes from the browser upload (axios `onUploadProgress`). The server sends
  the file to Cloudinary before it answers, so allow for a short wait at 100 %.
- **Replacement order:** the new image is uploaded first, then the record is updated, and only
  then is the old Cloudinary asset deleted. If the database update fails, the old image stays and
  the new asset is deleted.
- **Deletion results:** every DELETE response includes `media: { deleted, queued, kept }`.
  - `deleted`: Cloudinary assets removed now.
  - `queued`: Cloudinary failed to remove them. The record is still gone, and the asset is retried
    in the background (`assetcleanups`, with back-off) until it is removed.
  - `kept`: assets still referenced by another document, so not deleted.

**Diagnostics.** `GET /health` reports `imageStorage`:

- `ok`
- `unchecked`
- `misconfigured`: for example a cloud name with spaces
- `rejected`: Cloudinary refused the credentials or the permission
- `unreachable`

The server log names the exact cause, for example: `Cloudinary refused the upload (403: Request
forbidden due to missing permissions (actions=["create"])). The API key in CLOUDINARY_API_KEY is
not allowed to upload…`.

## 4. My Blog: Updates and Articles

Both content types share one collection (`posts`) and one object shape. They are told apart by
`type`: `"update"` or `"article"`.

### Post object

```json
{
  "id": "6748…",
  "type": "update",
  "title": "Health camp in Sardarshahar",
  "slug": "health-camp-in-sardarshahar",
  "description": "Plain text; line breaks are kept as \n.",
  "image": { "url": "…", "publicId": "personal-site/posts/…", "width": 1200, "height": 800, "format": "jpg", "bytes": 123456 },
  "link": "https://example.org/report",
  "views": 128,
  "reactions": { "heart": 12, "thumbsUp": 30 },
  "createdAt": "2026-11-28T06:02:11.512Z",
  "updatedAt": "2026-11-28T06:02:11.512Z"
}
```

- `image` is `null` when there is none; `link` is `null` when there is none.
- `description` is plain text, not HTML. Render it as text (keep the line breaks) and never with
  `dangerouslySetInnerHTML`.
- Public responses also include `"myReaction": "heart" | "thumbsUp" | null`: the reaction of the
  visitor whose `visitorId` was sent, or `null`.

### Admin endpoints (session; CSRF on changes)

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/posts?type=update\|article&search=&page=&limit=` | `type` defaults to `update`; `limit` default 20, max 50 |
| GET | `/admin/posts/:id` | |
| POST | `/admin/posts` | multipart or JSON, see the fields below; 201 with the post |
| PATCH | `/admin/posts/:id` | Only the fields sent change; see the fields below |
| DELETE | `/admin/posts/:id` | 200 `data: { "id", "deleted": true, "type", "media": { "deleted", "queued", "kept" } }` |

**POST fields**

| Field | Required | Rules |
|---|---|---|
| `type` | yes | `"update"` or `"article"` |
| `title` | yes | 1–200 characters after trimming |
| `description` | yes | 1–20000 characters after trimming |
| `link` | no | A full `http(s)://` URL, at most 2000 characters; empty or missing = none |
| `image` | no | File (see section 3) |

**PATCH fields** (all optional)

| Field | Rules |
|---|---|
| `title` | As for POST |
| `description` | As for POST |
| `link` | `""` removes the link; a URL replaces it |
| `image` | A new file replaces the old image; the old asset is deleted from Cloudinary |
| `removeImage` | `"true"` removes the image and deletes it from Cloudinary (ignored when a new `image` is sent) |

- `type` cannot be changed after creation.
- A field sent empty (for example `title: ""`) gets a 422; leave a field out to keep it.

**Deleting** removes the post, its Cloudinary image, its reaction records and its view records. It
disappears from every public endpoint immediately.

**Admin analytics:** every post in the admin list already carries `views`,
`reactions.heart`, `reactions.thumbsUp`, `createdAt` and `type`.

### Public endpoints (no auth)

| Method | Path | Notes |
|---|---|---|
| GET | `/posts?type=update\|article&search=&page=&limit=&visitorId=` | `type` defaults to `update`; `limit` default 10, max 50 |
| GET | `/posts/:slug?visitorId=` | 404 `Post not found`; does **not** count a view |
| GET | `/posts/stats` | `data: { "updates": 12, "articles": 5, "total": 17 }`, counted from the posts that exist |
| GET | `/posts/latest?visitorId=` | `data: { "update": Post \| null, "article": Post \| null }`: the single newest of each type, chosen independently |
| POST | `/posts/views` | Body `{ "visitorId", "postIds": ["…"] }` (1–50 ids): the Blogs page's view tracking, see below |
| POST | `/posts/:id/view` | Body `{ "visitorId" }` |
| GET | `/posts/:id/reactions?visitorId=` | |
| PUT | `/posts/:id/reaction` | Body `{ "visitorId", "reaction": "heart" \| "thumbsUp" \| null }` |

`GET /posts` and `GET /posts/:slug` return Post objects that include `myReaction`.

**`POST /posts/:id/view`** returns 200 with `data: { "postId", "views": 129, "counted": true }`.

**`GET /posts/:id/reactions`** and **`PUT /posts/:id/reaction`** both return 200 with
`data: { "postId", "reactions": { "heart": 12, "thumbsUp": 31 }, "myReaction": "thumbsUp" }`.

**Visitor id.** The browser makes a random id once, keeps it in `localStorage`, and sends it as
`visitorId`. It must be 16–64 characters of `A–Z a–z 0–9 _ -`; `crypto.randomUUID()` qualifies.
Only a keyed hash of it is stored, never the id itself or an IP address. When storage is blocked,
use one id per page load.

**Reaction rules:**

- Each visitor has at most one reaction per post.
- Sending the same reaction again changes nothing (no duplicate).
- Sending the other reaction switches it.
- `null` removes it.
- Counts are persisted on the post and returned by every endpoint above.
- 422 for an invalid `reaction` or `visitorId`; 404 for an unknown post.
- Rate limit: 60 per 5 minutes per IP.

**Statistics and latest.**

- There are no drafts: every post that exists is public, so `/posts/stats` counts all of them and
  deleted posts are never counted.
- `/posts/latest` returns `null` for a type with no posts. The `update` and `article` Post objects
  include `myReaction`.
- `stats`, `latest` and `views` can never be a post slug: a post titled "Stats" gets the slug
  `stats-2`.

**`POST /posts/views`** returns 200 with:

```json
{ "views": [{ "postId": "…", "views": 41, "counted": true }], "missing": ["…"] }
```

`views` has one entry per existing id sent (duplicates in the request are counted once).
`missing` lists the ids that do not exist (deleted posts). Those are ignored. Rate limit: shared
with the single view endpoint.

**View counting rule:**

- **Blogs page:** when a page of Update or Article cards has loaded and is shown, send **one**
  `POST /posts/views` with the ids of exactly those cards.
  - When "Load more" or infinite scroll shows more cards, send one call for just the new ones.
  - Never send ids that have not been shown.
- **Detail or popup:** when a visitor opens a post (its detail page, or a popup or expanded Update),
  call `POST /posts/:id/view`.
- Both endpoints share one window: a visitor counts at most **once per post per
  `VIEW_DEDUP_HOURS`** (default 6 hours). Inside that window `counted` is `false` and `views`
  is unchanged, so refreshing the page, or opening a post already seen in the list, adds nothing.
- A visitor counts at most **once per post per `VIEW_DEDUP_HOURS`** (default 6 hours). A refresh
  inside that window returns `counted: false` and does not add a view.
- Send it after the content has rendered, without awaiting it before rendering. A failure must
  not affect the page.
- Rate limit: 200 per 5 minutes per IP.

## 5. Postings (districts)

The state is always `"Rajasthan"`; the admin never enters it and the API ignores any `state`
sent. At most one posting is current. The database refuses a second one (unique partial index),
and switching is atomic.

### District object

```json
{
  "id": "6748…",
  "name": "Churu",
  "slug": "churu",
  "state": "Rajasthan",
  "tagline": "समृद्ध चूरू, विकसित चूरू",
  "designation": "District Collector & District Magistrate",
  "description": "Plain-text introduction to the district.",
  "heroImage": { "url": "…", "publicId": "personal-site/districts/…", "width": 1600, "height": 1067, "format": "jpg", "bytes": 345678 },
  "isCurrent": true,
  "tenure": "Current",
  "createdAt": "…",
  "updatedAt": "…",
  "counts": { "photos": 12, "initiatives": 5 }
}
```

- `tenure` is `"Current"` when `isCurrent` is true, otherwise `"Earlier"`.
- `tagline` may be `""`, and `heroImage` may be `null`.
- `counts` is included in every list response and every admin response.

### Admin endpoints (session; CSRF on changes)

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/districts?search=&page=&limit=` | `limit` default 50, max 100. Current first |
| GET | `/admin/districts/:id` | |
| POST | `/admin/districts` | Multipart or JSON, see the fields below; 201 |
| PATCH | `/admin/districts/:id` | Only the fields sent change; see the fields below |
| DELETE | `/admin/districts/:id` | 200 `data: { "id", "deleted": true, "slug", "removed": { "photos": 3, "initiatives": 2 }, "media": { "deleted", "queued", "kept" } }` |

**POST fields**

| Field | Required | Rules |
|---|---|---|
| `name` | yes | 1–80 characters, written in English letters (it becomes the slug). Must not be `Current`, `Latest` or `New` |
| `isCurrent` | no | `"true"` / `"false"`, default false |
| `tagline` | no | ≤ 200 characters |
| `designation` | yes | 1–160 characters |
| `description` | yes | 1–5000 characters |
| `image` | no | The hero image file |

**PATCH fields** (all optional): `name`, `isCurrent`, `tagline`, `designation`, `description`,
`image`, `removeImage` (`"true"` removes the hero image).

**Duplicates.** A name whose slug, or whose case-insensitive name, matches an existing posting
gets a 409 on `name`: `A posting for this district already exists`. This is checked before
anything is uploaded.

**Current posting rules:**

- `isCurrent: true` makes this the current posting and switches the previous one to `Earlier` in
  the same operation.
- `isCurrent: false` makes it an earlier posting. If it was the current one, no posting is current
  afterwards; nothing else is promoted.
- Deleting the current posting also leaves none current.

**Renaming** keeps the slug, so the page address does not change.

**Deleting a posting** also deletes its photos and initiatives, and every one of their Cloudinary
images, along with its hero image. This is hard deletion, not archival. Nothing remains that
points at the deleted district.

### Public endpoints (no auth)

| Method | Path | Returns |
|---|---|---|
| GET | `/districts` | **Array** (not paginated, at most 500) of District objects with `counts`, current first |
| GET | `/districts/current` | The current district's page object (see below), or `data: null` when none is current (still 200) |
| GET | `/districts/:slug` | The district page object; 404 `District not found` |
| GET | `/districts/:slug/photos?search=&page=&limit=` | Paginated Photo objects (`limit` default 24, max 60) |
| GET | `/districts/:slug/initiatives?search=&page=&limit=` | Paginated Initiative objects (`limit` default 24, max 60) |
| GET | `/districts/:slug/initiatives/:initiativeSlug` | One Initiative object; 404 `Initiative not found` |

The **district page object** is the District object plus:

```json
{
  "overview": {
    "districtName": "Churu",
    "state": "Rajasthan",
    "designation": "District Collector & District Magistrate",
    "tagline": "समृद्ध चूरू, विकसित चूरू",
    "description": "…",
    "tenure": "Current"
  },
  "counts": { "photos": 12, "initiatives": 5 },
  "sections": ["overview", "initiatives", "photos"]
}
```

`sections` is **always** `["overview", "initiatives", "photos"]`, also for a new district with no
initiatives or photos. Build the local navbar from it.

`counts` tells the page which sections are empty (`0`). For an empty district,
`/districts/:slug/photos` and `/districts/:slug/initiatives` answer 200 with:

```json
{ "success": true, "message": "Photos fetched", "data": [], "meta": { "page": 1, "limit": 24, "total": 0, "totalPages": 1 } }
```

An empty section is never a 404; only an unknown district slug is.

## 6. Photos

### Photo object

```json
{
  "id": "6748…",
  "district": { "id": "6748…", "slug": "churu", "name": "Churu", "isCurrent": true },
  "districtId": "6748…",
  "districtSlug": "churu",
  "title": "Sethani ka Johara",
  "description": "Short description shown in the photo popup.",
  "image": { "url": "…", "publicId": "personal-site/photos/…", "width": 1600, "height": 1067, "format": "jpg", "bytes": 245873 },
  "createdAt": "…",
  "updatedAt": "…"
}
```

`title` is the hover heading on the image card. `description` appears below the title in the
image popup.

### Admin endpoints (session; CSRF on changes)

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/photos?district=<districtId>&search=&page=&limit=` | `district` is **required** (422 without it, 404 if unknown). `limit` default 24, max 60. `search` matches the title within that district |
| GET | `/admin/photos/:id` | |
| POST | `/admin/photos` | Multipart, see the fields below; 201 |
| PATCH | `/admin/photos/:id` | Optional `title`, `description`, `image` (replaces the old image) |
| DELETE | `/admin/photos/:id` | 200 `data: { "id", "deleted": true, "districtId", "media": { "deleted", "queued", "kept" } }` |

**POST fields** (all required)

| Field | Rules |
|---|---|
| `district` | A district id |
| `image` | The photograph (file) |
| `title` | 1–160 characters |
| `description` | 1–2000 characters |

- An unknown district gets a 422 on `district`: `This district does not exist. Reload the page.`
- A missing file gets a 422 on `image`: `Choose an image to upload`.
- A photo's district cannot be changed after creation; a `district` sent in a PATCH is ignored.

### Public endpoints (no auth)

| Method | Path | Notes |
|---|---|---|
| GET | `/photos?district=<slug>&page=&limit=` | The **Gallery**: all photos newest first, or one district's with `district=<slug>` (404 if unknown). `limit` default 30, max 60 |

`/districts/:slug/photos` (section 5) returns the same records, filtered by that district. There
is no separate gallery copy.

## 7. Initiatives

### Initiative object

```json
{
  "id": "6748…",
  "district": { "id": "6748…", "slug": "churu", "name": "Churu", "isCurrent": true },
  "districtId": "6748…",
  "districtSlug": "churu",
  "slug": "code-churu",
  "title": "Code Churu",
  "tagline": "Short text under the title on the compact card",
  "description": "Full description shown in the detailed popup",
  "image": { "url": "…", "publicId": "personal-site/initiatives/…", "width": 1600, "height": 1067, "format": "jpg", "bytes": 245873 },
  "createdAt": "…",
  "updatedAt": "…"
}
```

`slug` is unique within its district and never changes. Use it for
`/postings/:districtSlug/initiatives/:slug` links.

### Admin endpoints (session; CSRF on changes)

| Method | Path | Notes |
|---|---|---|
| GET | `/admin/initiatives?district=<districtId>&search=&page=&limit=` | As for photos |
| GET | `/admin/initiatives/:id` | |
| POST | `/admin/initiatives` | Multipart, see the fields below; 201 |
| PATCH | `/admin/initiatives/:id` | Optional `title`, `tagline`, `description`, `image` |
| DELETE | `/admin/initiatives/:id` | 200 `data: { "id", "deleted": true, "districtId", "media": { "deleted", "queued", "kept" } }` |

**POST fields** (all required)

| Field | Rules |
|---|---|
| `district` | A district id |
| `image` | File |
| `title` | 1–160 characters |
| `tagline` | 1–240 characters |
| `description` | 1–10000 characters |

### Public endpoints (no auth)

| Method | Path | Notes |
|---|---|---|
| GET | `/initiatives/latest` | **Array**: for each district that has initiatives, its single newest one (by `createdAt`), see below |
| GET | `/districts/:slug/initiatives` | All of one district's initiatives (section 5) |

In `/initiatives/latest`:

- The array is ordered like the postings: current first, then the most recently added district.
- A district without initiatives is left out.
- Each item is an Initiative object whose `district` also has `tenure`.

## 8. Settings (theme)

The themes are the site's existing palettes: `"light"` and `"dark"`. The default is `"light"`
until the admin saves one.

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/settings` | public | `data: { "theme": "light", "themes": ["light", "dark"], "updatedAt": "…" \| null }` |
| GET | `/admin/settings` | session | Same as the public response |
| PATCH | `/admin/settings` | session + CSRF | Body `{ "theme": "dark" }`; 200 with the new settings; 422 for an unknown theme |

## 9. Other

| Method | Path | Notes |
|---|---|---|
| GET | `/health` | `data: { status: "ok" \| "degraded", database: "connected" \| "disconnected", imageStorage: "ok" \| "unchecked" \| "misconfigured" \| "rejected" \| "unreachable", timestamp, environment, uptimeSeconds }` |
| GET | `/sitemap` | `data: { districts: [{ slug, updatedAt }], posts: [{ slug, type, updatedAt }], initiatives: [{ slug, districtSlug, updatedAt }] }` |

## 10. Rate limits

| Scope | Limit |
|---|---|
| All requests | 1500 per 15 minutes per IP |
| Failed logins | 10 per 15 minutes per IP |
| Reactions | 60 per 5 minutes per IP |
| Views | 200 per 5 minutes per IP |

A request over the limit gets a 429 with a message, plus the standard `RateLimit-*` headers.

## 11. Collections

| Collection | Holds | Key indexes |
|---|---|---|
| `admins` | Super Admin: name, email, bcrypt `password` (never returned), `role: "super_admin"`, `status: "active" \| "disabled"`, `passwordChangedAt`, `lastLoginAt`, timestamps | unique `email` |
| `adminsessions` | One signed-in browser: keyed hash of the cookie, admin, `expiresAt`, user agent | unique `tokenHash`; TTL on `expiresAt` |
| `posts` | Updates and Articles (fields above) | unique `slug`; `{type, createdAt}` |
| `postreactions` | `{ post, visitor (hash), reaction }`, one per visitor per post | unique `{post, visitor}` |
| `postviews` | `{ post, visitor (hash), expiresAt }`: dedup window | unique `{post, visitor}`; TTL on `expiresAt` |
| `districts` | Postings (fields above) | unique `slug`; unique partial `{isCurrent}` where `isCurrent: true` (`one_current_posting`) |
| `photos` | `{ district → districts._id, districtSlug, image, title, description }` | `{district, createdAt}` |
| `initiatives` | `{ district → districts._id, districtSlug, slug, image, title, tagline, description }` | unique `{district, slug}`; `{district, createdAt}` |
| `settings` | Single document `{ key: "site", theme }` | unique `key` |
| `assetcleanups` | Cloudinary deletions to retry | unique `publicId` |

Relationships: a photo or initiative references exactly one district by `_id` and stores that
district's slug. Deleting a district deletes them. A Cloudinary image is owned by exactly one
document, and an asset still referenced anywhere is never deleted.
