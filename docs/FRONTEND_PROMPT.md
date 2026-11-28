# Frontend Implementation — Connect the IAS Officer Website and Super Admin Panel to the New Backend

You are working **only inside the FRONTEND project** (React 19 + Vite + react-router-dom 7 +
Tailwind 4 + axios + lucide-react). Its backend is a separate Express + MongoDB + Cloudinary API.
It has been completely rebuilt and is already implemented and tested. **Do not modify the
backend, and do not assume the backend folder is available.** Everything you need from it is in
this prompt. Section B is the exact API contract, taken from the running code: do not invent
endpoints, fields or behaviour that are not listed there.

Goal: every piece of content the Super Admin manages (Updates, Articles, Postings/districts,
Photos, Initiatives, the website theme) comes from the API. All dummy, static and hardcoded
copies of that content are **deleted, not hidden**. The public design, hero sections, local
navbars, sticky boundaries, lightboxes, responsive behaviour and animations are preserved.

---

## A. Before you change anything

1. **Inspect the whole project:** `src/App.jsx`, `src/pages/**`, `src/components/**`,
   `src/lib/**`, `src/services/**`, `src/data/**`, `index.html`, `vercel.json`,
   `scripts/generate-sitemap.mjs`, `e2e/**`, `docs/**`.
   - Note where each public section gets its data today.
   - Known data sources:
     - `src/data/postings.js` (hardcoded districts, initiatives and photos)
     - `src/data/journey.js` (About copy, plus `STOPS` derived from the postings)
     - `GET /site` (site settings, postings, articles) through `PublicLayout` / `SiteContext`
     - `/blogs/feed`, `/gallery`, `/postings/:slug`, `/initiatives/:slug`, comments, the
       `/admin/preview/*` routes
     - signed direct Cloudinary uploads (`/admin/uploads/signature`)
2. **Remove the backend endpoints that no longer exist.** Delete every call to them:
   - `GET /site`
   - `GET /blogs/feed`, `GET /blogs/:slug`
   - `/blogs/:id/comments`, `/blogs/:id/reactions` (the old reaction types)
   - `GET /gallery`
   - `GET /postings`, `GET /postings/:slug`, `GET /postings/:slug/initiatives/:slug`
   - `GET /initiatives/:slug`
   - `/admin/preview/*`, `/admin/blogs*`, `/admin/postings*`, `/admin/gallery*`, `/admin/testimonials*`
   - `/admin/comments*`, `/admin/site`, `/admin/dashboard`, `/admin/uploads/signature`, `/admin/account/profile*`

   **Comments, testimonials, drafts/publish status, pinned or featured posts, preview links,
   videos, documents, rich-text bodies and signed browser uploads no longer exist** in the
   backend. Remove their UI and code completely.
3. **Keep the existing auth plumbing.** It already matches the backend: `src/lib/api.js`
   (`withCredentials`, the `X-CSRF-Token` interceptor, the 401 → `SESSION_ENDED` event),
   `src/lib/auth.js` (an in-memory CSRF token), `src/pages/admin/session.jsx` (`SessionProvider`,
   `useSession`) and `src/pages/admin/Login.jsx`. Keep these and build on them.

---

## B. API contract (exact)

**Base URL:** `import.meta.env.VITE_API_URL`. Local: `http://localhost:5000/api`. Production:
`/api` through a Vercel rewrite to the backend (recommended), otherwise the backend's full
`https://…/api`. All paths below are relative to this base.

### B1. Envelope, errors, pagination

- **Success:** `{ success: true, message, data }`.
- **Lists:** add `meta: { page, limit, total, totalPages }`, where `totalPages` ≥ 1. The existing
  `unwrap()` returns `data`; for paginated lists you also need `meta`, so add a helper that
  returns `{ items: res.data.data, meta: res.data.meta }`.
- **Error:** `{ success: false, message, errors: [{ field, message }] }`. `src/lib/api.js` already
  turns it into an `Error` with `.status`, `.message` and `.fields`. Show `.fields` next to the
  matching form inputs (field names are exactly the request field names) and `.message` in an
  alert.
- **Status codes:**
  - 400 unreadable request
  - 401 not signed in or session ended
  - 403 CSRF or Origin failure (`"Your security token is missing or out of date. Reload the page."`)
  - 404 not found
  - 409 duplicate
  - 413 image too large
  - 415 unsupported image type
  - 422 validation
  - 429 rate limited
  - 500 server error
  - 502 Cloudinary upload failed (nothing was saved)
  - 503 database unreachable
- **Query parameters:** `?page=` (from 1), `?limit=`, `?search=`. `search` is a case-insensitive
  plain-text match on the title (for postings, on the district name), at most 100 characters.
  Invalid `page`/`limit` → 422.
- **Ids and dates:** ids are 24-character hex strings. Timestamps are ISO 8601 UTC strings; format
  them for display with the existing `src/lib/format.js` helpers.

### B2. Image object (every uploaded image)

```json
{ "url": "https://res.cloudinary.com/<cloud>/image/upload/v…/personal-site/<folder>/<id>.jpg",
  "publicId": "personal-site/<folder>/<id>", "width": 1600, "height": 1067, "format": "jpg", "bytes": 245873 }
```

- Display `url`. `width`/`height` may be `null`; use them for aspect ratio when present.
- For responsive sizes, insert a Cloudinary transformation after `/upload/`, e.g.
  `/upload/f_auto,q_auto,w_800/`.
- **Adapt the existing `<Img>` and `<Lightbox>` components** (they used `{ secure_url,
  public_id }`) to this `{ url, publicId }` shape and update every caller. Remove the old shape
  and the `static:` image handling.

### B3. Auth (cookie session + CSRF)

**Session cookie**

- The server sets an **HttpOnly** session cookie on login. The browser cannot read it.
- Every request uses `withCredentials: true` (already in `api.js`).
- **Never** store a token, a `"loggedIn"` flag or admin data in `localStorage`/`sessionStorage`.

**CSRF token**

- `POST /admin/login` and `GET /admin/me` return `csrfToken`. Keep it in memory only (already done
  in `lib/auth.js`).
- Send it as `X-CSRF-Token` on every POST/PUT/PATCH/DELETE to `/admin/*` (already done by the
  interceptor).
- After a page load, `GET /admin/me` restores it.

**`POST /admin/login`**

- **Body:** `{ email, password }`.
- **200:** `data: { admin: { id, name, email, role: "super_admin", status, passwordChangedAt },
  csrfToken }`.
- **401:** `"Invalid email or password."`.
- **422:** field errors on `email` / `password`.
- **429:** too many failed attempts (10 per 15 minutes).

**`GET /admin/me`**

- **200:** `{ admin, csrfToken }`.
- **401:** when not signed in.

**`POST /admin/logout`**

- **200:** ends the session on the server and clears the cookie.

**`PATCH /admin/account/password`**

- **Body:** `{ currentPassword, newPassword, confirmPassword }`.
- **New-password rules:** 10–72 characters; at least one letter, one number and one symbol; no
  leading or trailing space; different from the current password; confirmation must match.
- **200:** `data: { otherSessionsEnded: <number> }`. Other browsers are signed out; this session
  stays signed in.
- **422 field errors:**
  - `currentPassword`: `"The current password is incorrect"`
  - `newPassword`: the specific rule that failed
  - `confirmPassword`: `"The two new passwords do not match"`

### B4. Uploads (multipart)

Create and edit requests for posts, postings, photos and initiatives use **`FormData`**.

- **Fields:** the text fields, plus **at most one file in the field named `image`**.
- **Booleans:** append the strings `"true"`/`"false"`.
- **Do not set `Content-Type` manually**; axios and the browser add the boundary.
- **Edits without a new file** may be sent as JSON instead.

**File rules**

- Accepted types: JPEG, PNG, WebP, AVIF, GIF. The server checks the real file bytes.
- Maximum size: **10 MB**.
- **Mirror both checks in the browser** before uploading (accept
  `"image/jpeg,image/png,image/webp,image/avif,image/gif"`, and check `file.size`). Still handle
  the server answers: 415 (wrong type), 413 (too large), 502 (Cloudinary failed: show "The image
  could not be uploaded. Please try again." and keep the form filled in).

**Progress:** use axios `onUploadProgress` to show a progress bar. After 100 % the server is still
sending the file to Cloudinary, so show "Processing…" until the response arrives.

**Server-side guarantees:** the old image is deleted only after the new one is saved, and a
failed upload never creates a record or removes an existing image.

### B5. My Blog: Updates and Articles

**Post object**

```json
{ "id", "type": "update" | "article", "title", "slug", "description": "plain text with \n line breaks",
  "image": Image | null, "link": "https://…" | null, "views": 128,
  "reactions": { "heart": 12, "thumbsUp": 30 }, "createdAt", "updatedAt" }
```

- Public responses also include `"myReaction": "heart" | "thumbsUp" | null`.
- `description` is **plain text**. Render it as text with paragraphs/line breaks kept
  (`white-space: pre-line`, or split on blank lines). Never render it as HTML.

**Admin endpoints**

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/admin/posts` | `?type=update\|article` (default `update`) `&search=&page=&limit=` (limit default 20, max 50) | paginated Post[] (newest first) |
| GET | `/admin/posts/:id` | | Post |
| POST | `/admin/posts` | FormData: `type` (required), `title` (required, ≤200), `description` (required, ≤20000), `link` (optional full http(s) URL, ≤2000), `image` (optional file) | **201** Post |
| PATCH | `/admin/posts/:id` | FormData or JSON, any of: `title`, `description`, `link` (`""` removes it), `image` (replaces), `removeImage` (`"true"` removes the image). `type` cannot change | Post |
| DELETE | `/admin/posts/:id` | | `{ id, deleted: true, type }` |

**Public endpoints**

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/posts` | `?type=update\|article` (default `update`) `&search=&page=&limit=` (default 10, max 50) `&visitorId=` | paginated Post[] with `myReaction` |
| GET | `/posts/:slug` | `?visitorId=` | Post with `myReaction`; 404 `"Post not found"`. Does **not** count a view |
| POST | `/posts/:id/view` | `{ visitorId }` | `{ postId, views, counted }` |
| GET | `/posts/:id/reactions` | `?visitorId=` | `{ postId, reactions: { heart, thumbsUp }, myReaction }` |
| PUT | `/posts/:id/reaction` | `{ visitorId, reaction: "heart" \| "thumbsUp" \| null }` | `{ postId, reactions, myReaction }` |

**Visitor id:** the existing `src/lib/visitor.js` `visitorId()`. It must produce 16–64 characters
of `[A-Za-z0-9_-]`; `crypto.randomUUID()` qualifies, so keep it.

**Reaction rules:**

- One reaction per visitor per post.
- Sending the same reaction again changes nothing.
- Sending the other reaction switches it.
- `null` removes it.

**View rule:**

- Call `POST /posts/:id/view` once when a visitor **opens** a post: the detail page, and any popup
  or expanded view of an Update if the UI has one.
- Fire and forget, after rendering. Never block or fail the page on it.
- The server counts a visitor once per post per 6 hours.
- Update the displayed view count from the response.

### B6. Postings (districts)

**District object**

```json
{ "id", "name", "slug", "state": "Rajasthan", "tagline": "" | "…", "designation", "description",
  "heroImage": Image | null, "isCurrent": true, "tenure": "Current" | "Earlier",
  "createdAt", "updatedAt", "counts": { "photos": 12, "initiatives": 5 } }
```

**Admin endpoints**

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/admin/districts` | `?search=&page=&limit=` (default 50, max 100). Current first, then newest added | paginated District[] |
| GET | `/admin/districts/:id` | | District |
| POST | `/admin/districts` | FormData: `name` (required, ≤80, English letters), `isCurrent` (`"true"`/`"false"`, default false), `tagline` (optional, ≤200), `designation` (required, ≤160), `description` (required, ≤5000), `image` (optional hero image) | **201** District |
| PATCH | `/admin/districts/:id` | Any of the same fields, plus `removeImage` (`"true"`) | District |
| DELETE | `/admin/districts/:id` | | `{ id, deleted: true, slug, removed: { photos, initiatives } }` |

**Rules**

- **State:** never sent; always Rajasthan.
- **Duplicate name:** **409** with field `name`, `"A posting for this district already exists"`.
- **Unusable names:** a name without English letters, or the names `Current`, `Latest` or `New`,
  get a 422 on `name`.
- **Current posting:**
  - `isCurrent: true` makes this the **only** current posting; the previous one becomes
    `Earlier` automatically.
  - `isCurrent: false` on the current posting leaves **no** current posting (nothing is
    promoted).
- **Renaming** keeps the `slug`, so the URL does not change.
- **Deleting** a posting also deletes **all its photos and initiatives** and their images.

**Public endpoints**

| Method | Path | Response |
|---|---|---|
| GET | `/districts` | **Array** (not paginated) of District, current first |
| GET | `/districts/current` | District page object, or `data: null` when none is current |
| GET | `/districts/:slug` | District page object; 404 `"District not found"` |
| GET | `/districts/:slug/photos?search=&page=&limit=` | paginated Photo[] (limit default 24, max 60) |
| GET | `/districts/:slug/initiatives?search=&page=&limit=` | paginated Initiative[] (default 24, max 60) |
| GET | `/districts/:slug/initiatives/:initiativeSlug` | Initiative; 404 `"Initiative not found"` |

**District page object** = District +
`overview: { districtName, state, designation, tagline, description, tenure }` + `counts` +
`sections`.

- `sections` is `["overview"]`, plus `"initiatives"` and/or `"photos"` (in that order) when they
  have items.
- Build the district page's **local navbar** from `sections`.

### B7. Photos

**Photo object**

```json
{ "id", "district": { "id", "slug", "name", "isCurrent" }, "districtId", "districtSlug",
  "title", "description", "image": Image, "createdAt", "updatedAt" }
```

`title` is the heading shown when hovering the image card. `description` is the short text below
the title in the image popup.

**Admin endpoints**

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/admin/photos` | `?district=<districtId>` (**required**; 422 without it, 404 if unknown) `&search=&page=&limit=` (default 24, max 60) | paginated Photo[] of that district only |
| GET | `/admin/photos/:id` | | Photo |
| POST | `/admin/photos` | FormData: `district` (district id, required), `image` (required file), `title` (required, ≤160), `description` (required, ≤2000) | **201** Photo |
| PATCH | `/admin/photos/:id` | Any of: `title`, `description`, `image` (replace). The district cannot change | Photo |
| DELETE | `/admin/photos/:id` | | `{ id, deleted: true, districtId }` |

**Create errors**

- An unknown district: 422 on `district`, `"This district does not exist. Reload the page."`
- No file: 422 on `image`, `"Choose an image to upload"`.

**Public endpoints**

| Method | Path | Response |
|---|---|---|
| GET | `/photos?district=<slug>&page=&limit=` (default 30, max 60) | The **Gallery**: all photos newest first, or one district's |

`/districts/:slug/photos` returns **the same records** for one district.

### B8. Initiatives

**Initiative object**

```json
{ "id", "district": { "id", "slug", "name", "isCurrent" }, "districtId", "districtSlug", "slug",
  "title", "tagline", "description", "image": Image, "createdAt", "updatedAt" }
```

- `tagline` appears under the title on the compact card.
- `image` and `description` appear in the detailed popup.
- `slug` is unique within its district.

**Admin endpoints**

| Method | Path | Body / query | Response |
|---|---|---|---|
| GET | `/admin/initiatives` | `?district=<districtId>` (**required**) `&search=&page=&limit=` | paginated Initiative[] |
| GET | `/admin/initiatives/:id` | | Initiative |
| POST | `/admin/initiatives` | FormData: `district` (required), `image` (required), `title` (required, ≤160), `tagline` (required, ≤240), `description` (required, ≤10000) | **201** Initiative |
| PATCH | `/admin/initiatives/:id` | Any of: `title`, `tagline`, `description`, `image` | Initiative |
| DELETE | `/admin/initiatives/:id` | | `{ id, deleted: true, districtId }` |

**Public endpoints**

| Method | Path | Response |
|---|---|---|
| GET | `/initiatives/latest` | **Array**: exactly one newest initiative per district that has any (districts without initiatives are left out), current posting first. Each item's `district` also has `tenure` |

### B9. Settings (theme) and other

| Method | Path | Auth | Body | Response |
|---|---|---|---|---|
| GET | `/settings` | public | | `{ theme: "light" \| "dark", themes: ["light", "dark"], updatedAt }` |
| GET | `/admin/settings` | admin | | Same as `/settings` |
| PATCH | `/admin/settings` | admin + CSRF | `{ theme }` | New settings; 422 for an unknown theme |
| GET | `/sitemap` | public | | `{ districts: [{ slug, updatedAt }], posts: [{ slug, type, updatedAt }], initiatives: [{ slug, districtSlug, updatedAt }] }` |
| GET | `/health` | public | | `{ status, database, … }` |

---

## C. Global changes

1. **Services.**
   - Rewrite `src/services/public.js` and `src/services/admin.js` to call **only** the
     endpoints in section B: one function per endpoint, plus a `toFormData(fields, file)` helper
     and an `onUploadProgress` option on create/update.
   - Delete the preview helpers (`isPreview`, `path()`) and every `?preview=1` branch, along with
     `components/ui/PreviewBanner.jsx`.
2. **Remove hardcoded content.**
   - **Delete `src/data/postings.js`** and every import of `POSTINGS`, `postingBySlug` or
     `neighbours`.
   - From `src/data/journey.js`, delete `STOPS` and anything else derived from postings.
   - **Delete** `src/lib/initiatives.js` if it only serves the hardcoded data.
   - Delete the images under `public/images/places`, the event/initiative/photo images and the
     startup logos used only by the removed data. Grep for each file before deleting it, and
     keep the images the remaining static design still uses (e.g. the portrait).
   - Nothing may fall back to old data when the API returns an empty list.
3. **Site identity copy.** `GET /site` is gone. The officer's name, display name ("Abhishek
   Surana, IAS"), designation line, footer note ("This is the personal website of Abhishek
   Surana. It is not an official government portal."), social links and About biography are
   **not** managed by the admin panel. Move them into one static module
   (`src/lib/siteProfile.js`) and keep the existing values the site shows today; do not invent
   new facts.
   - Replace `SiteContext` / `useSite()` with this module plus the new API data.
   - Update `Header`, `Footer`, `Seo`, `About*`, `Home` and `WritingPage` accordingly.
   - Remove the `aboutContent`/`education` sections, which were API-driven and empty.
4. **Global theme.**
   - On app start (in `main.jsx` or the root layout, for public **and** admin pages) call
     `GET /settings` and apply it: set `document.documentElement.dataset.theme`, and set
     `<meta name="theme-color">` to `#0d1922` for dark or `#f7f4ee` for light.
   - The admin's choice applies to **every visitor**, so remove the per-visitor theme toggle from
     the header (`ThemeToggle` in `Header.jsx`, `src/lib/theme.js` `useTheme`).
   - The inline script in `index.html` may keep reading `localStorage("as_theme")` **only as a
     first-paint hint**. After every `/settings` response, overwrite that key with the server
     value. The server value always wins.
5. **Loading, empty and error states.** Use the existing `States` components (`PageSkeleton`,
   `ErrorState` with retry) on every page and section. Each empty state is a short sentence, never
   old placeholder data.
6. **Routes** (`src/App.jsx`):
   - Keep `/`, `/about`, `/postings`, `/postings/:slug`, `/postings/:slug/initiatives/:initiativeSlug`,
     `/writings`, `/writings/:slug` and `/gallery`.
   - Redirect `/initiatives/:slug` to `/postings`; `LegacyInitiative` and its API are gone.
   - Keep the other existing redirects.
   - Replace `PostingRoute` with a single API-driven district page.
7. **Sitemap.** In `scripts/generate-sitemap.mjs`, read the new shape: `districts[].slug` →
   `/postings/<slug>`; `initiatives[]` → `/postings/<districtSlug>/initiatives/<slug>`;
   `posts[].slug` → `/writings/<slug>`.
8. **Environment.** `.env.example` keeps only `VITE_API_URL` and `VITE_SITE_URL`. No secret may
   ever be a `VITE_` variable. For production, add to `vercel.json`, **before** the SPA
   catch-all, the rewrite `{ "source": "/api/:path*", "destination": "https://<backend-host>/api/:path*" }`.
   Leave `<backend-host>` as a clearly marked placeholder for the owner to fill in, and document
   `VITE_API_URL=/api`. Exclude `api/` from the SPA catch-all regex.

---

## D. Public website, page by page

### Home (`src/pages/Home.jsx` and `src/components/home/*`)

- **Hero / current posting:** `GET /districts/current`. Show its name, designation, tagline and
  a link to `/postings/<slug>`. When `data` is `null`, hide the current-posting part (no
  fallback text about any district).
- **Journey / postings preview:** `GET /districts`. Cards use `name`, `state` ("Rajasthan"),
  `tenure` ("Current"/"Earlier"), `designation`, `heroImage`. The current posting is first, as
  the API orders it.
- **Initiatives preview:** `GET /initiatives/latest`. Show **exactly one card per district**,
  in the API's order: image, title, tagline, district name. Clicking opens that initiative (its
  popup on the district page: `/postings/<districtSlug>/initiatives/<slug>`). Do not fetch all
  initiatives.
- **Gallery showcase:** `GET /photos?limit=<n>`.
- **Writings showcase:** `GET /posts?type=article&limit=4`. If the design also shows updates,
  use `GET /posts?type=update&limit=<n>`.
- Keep every existing animation, marquee and layout.

### About (`src/pages/About.jsx`)

- Static biography from `siteProfile.js` / `journey.js` (unchanged copy).
- The **service line / timeline of postings** comes from `GET /districts` (name, designation,
  tenure, link). Remove every use of `STOPS` / `POSTINGS`.

### Postings listing (`src/pages/Postings.jsx`)

- `GET /districts`. Render the existing `DistrictCard` with `name`, `state`, `tenure` badge
  ("Current" or "Earlier"), `designation`, `tagline` and `heroImage` (keep the existing fallback
  visual when `heroImage` is null).
- Empty: "Postings will appear here soon."

### Header → Postings dropdown (`PostingsMenu.jsx`)

- `GET /districts`, the same data as above. Fetch it once and share it (a small context or
  cached fetch), not on every open.

### District detail (`/postings/:slug`)

Build one API-driven page that keeps the current `DistrictPage` design: hero, local navbar,
sticky boundaries, sections and modal.

- **Data:** `GET /districts/:slug` (on 404, render `NotFound`).
- **Hero:** district `name`; `tagline` directly below it (omit when empty); `designation` below
  that; `description` below that; `heroImage` as the hero background/image; a "Current"/"Earlier"
  badge from `tenure`.
- **Local navbar:** generated from `sections` (`overview`, then `initiatives` and `photos` only if
  present), with the existing sticky behaviour and anchors.
- **Overview:** render `overview` (`districtName`, `state`, `designation`, `tagline`,
  `description`, `tenure`) in the existing overview design. Do **not** add achievements,
  statistics or history; only these fields exist.
- **Initiatives section:** `GET /districts/:slug/initiatives?limit=60` (paginate with a "Show
  more" button when `meta.totalPages > 1`).
  - Compact cards show `title` + `tagline`.
  - Clicking opens the existing `InitiativeModal` with `image`, `title`, `tagline` and
    `description` (plain text with line breaks), and updates the URL to
    `/postings/:slug/initiatives/:initiativeSlug`.
  - Opening that URL directly loads `GET /districts/:slug/initiatives/:initiativeSlug` and shows
    the modal over the district page (404 → close the modal and show the page).
  - Remove the startups list and other fields that no longer exist (`category`, `status`,
    `gallery`, `startups`).
- **Photos section:** `GET /districts/:slug/photos?limit=24` with "Show more". Use the existing
  `PhotoGrid` and `Lightbox`: hover shows `title`; the popup shows the image, then `title`, then
  `description`.
- Previous/next posting links (if the design has them) come from the order of `GET /districts`.
- Delete `PostingPage.jsx`, `InitiativePage.jsx`, `LegacyInitiative.jsx` and
  `components/posting/Sections.jsx` / `Breadcrumb.jsx` once the new page covers them. Grep for
  imports first.

### Gallery (`src/pages/Gallery.jsx`)

- `GET /photos?page=&limit=30` with infinite scroll or "Load more".
- Optional district filter chips from `GET /districts`, passing `?district=<slug>`.
- Each item shows the image with its `title` on hover. The lightbox shows the image, `title`,
  `description` and district name (linking to `/postings/<districtSlug>`).
- This is the same data as the district Photos sections; do not keep a separate gallery list.

### Writings: Updates and Articles (`src/pages/Writings.jsx`, `useFeed.js`, `components/feed/*`)

- **Toggle:** Updates (default) / Articles. It maps to `GET /posts?type=update|article&page=&limit=10&visitorId=`.
  Keep the selected tab in the URL (`?type=article`).
- **Search box:** passes `search` for the selected type only.
- Paginated with "Load more" (or infinite scroll) using `meta`.
- **Each item shows:**
  - `title`, `description` (plain text, clamped in the list), and `image` when present
  - `link` as an external link card/button (`target="_blank" rel="noopener noreferrer"`) when
    present
  - the date from `createdAt`
  - `views` (eye icon)
  - the reaction bar (below)
- **Remove** comments (`components/feed/Comments.jsx`), rich text, video and link-preview fields
  that no longer exist.
- **Detail page `/writings/:slug`:**
  - `GET /posts/:slug?visitorId=` (404 → `NotFound`). Show the full title, image, description,
    link, date, views and reaction bar.
  - **After it renders, call `POST /posts/:id/view`** once (fire and forget) and update `views`
    from the response.
  - If Updates open in a popup or expanded view in the list, call the same endpoint when it
    opens.
- **Reaction bar (`ReactionBar.jsx`):** only **Heart ❤️** and **Thumbs up 👍**, each with its
  count from `reactions`.
  - The visitor's `myReaction` is highlighted (`aria-pressed="true"`).
  - **Clicking:**
    - an unselected reaction sends it
    - the selected one sends `null` (removes it)
    - the other one switches
  - Request: `PUT /posts/:id/reaction` with `{ visitorId, reaction }`.
  - Update the counts and `myReaction` **from the response**. You may update optimistically, but
    then roll back on error.
  - Disable the buttons while the request is in flight. On 429, show "Please wait a moment."

---

## E. Super Admin panel

### E1. Shell, routing and protection (`src/pages/admin/AdminApp.jsx`)

**Routes**

- `/admin`: the Login page when signed out; signed in → redirect to `/admin/dashboard`.
- Everything else under `/admin/*` is inside `RequireAdmin` (signed out → `/admin`). The backend
  also enforces this on every API call.

| Route | Page |
|---|---|
| `/admin/dashboard` | Dashboard |
| `/admin/blog?type=update\|article&search=` | My Blog |
| `/admin/blog/new?type=update\|article` | Create Update / Article |
| `/admin/blog/:id/edit` | Edit Update / Article |
| `/admin/postings?search=` | Postings |
| `/admin/postings/new` | Add Posting |
| `/admin/postings/:id/edit` | Edit Posting |
| `/admin/photos?district=<districtId>&search=` | Photos |
| `/admin/photos/new?district=<districtId>` | Add Photo |
| `/admin/photos/:id/edit` | Edit Photo |
| `/admin/initiatives?district=<districtId>&search=` | Initiatives |
| `/admin/initiatives/new?district=<districtId>` | Add Initiative |
| `/admin/initiatives/:id/edit` | Edit Initiative |
| `/admin/account` | My Account |
| `*` | → `/admin/dashboard` |

**Sidebar**

- Exactly these six items, in this order, each with a lucide icon: **Dashboard**
  (LayoutDashboard), **My Blog** (PenLine), **Postings** (MapPinned), **Photos** (Images),
  **Initiatives** (Lightbulb), **My Account** (UserRound).
- At the bottom: **View Site** (opens `/` in a new tab) and **Sign Out** (`session.signOut()`,
  then navigate to `/admin`, with a loading state).
- On mobile the sidebar is a drawer behind a menu button.
- Highlight the active item.

**Remove the old pages:** `Posts.jsx`, `PostEditor.jsx`, `PostingsAdmin.jsx`,
`PostingWorkspace.jsx`, `GalleryAdmin.jsx`, `InitiativeEditor.jsx`, `CommentsAdmin.jsx`,
`SettingsAdmin.jsx`, `components/admin/RichEditor.jsx`, `components/admin/posting/*`, the
signed-upload code in `components/admin/Uploads.jsx`, and `ListEditor.jsx` if unused.

- Then remove any dependency no longer imported anywhere (e.g. `@tiptap/*`, `dompurify` if
  `RichText.jsx` is gone). Verify with grep.
- Keep `useUnsavedChanges` for the new forms if it fits.

**When a session ends:** any admin API 401 (session expired, or ended by a password change
elsewhere) must send the user to `/admin` with the message "Your session ended. Please sign in
again." The existing `SESSION_ENDED` event already signals this.

### E2. Login (`/admin`)

Keep the existing Login page and its behaviour:

- email and password fields with show/hide
- client-side validation
- a disabled button with a spinner while signing in
- clear errors for 401, 422 and 429, and for a network failure
- the responsive split layout
- no credentials shown anywhere

On success, go to `/admin/dashboard`.

### E3. Dashboard (`/admin/dashboard`)

- A navigation hub only. Keep the existing welcome banner ("Welcome, {admin.name}", "Signed in
  as {admin.email}", Logout button).
- Below it, a responsive grid of **five cards**: My Blog, Postings, Photos, Initiatives and My
  Account. Each has an icon, a title and a one-line description, and the whole card links to its
  page.
- **No analytics, charts or counts**, and no API call apart from the session.
- Remove the old Overview, stats and recent-comments code and its `/admin/dashboard` API call.

### E4. My Blog (`/admin/blog`)

**Header row**

- Title "My Blog".
- Toggle **Updates | Articles** (segmented control, `aria-pressed`). **Updates is selected by
  default.** The selection lives in `?type=`.
- Search input (debounced 300 ms, in `?search=`): it searches only the selected type.
- Create action. On screens below `sm` it is an icon-only **pencil** button
  (`aria-label="Create Update"` or `"Create Article"`). From `sm` up it is a button with a pencil
  icon and the text **"Create Update"** or **"Create Article"**, matching the toggle. It links to
  `/admin/blog/new?type=<type>`.

**List**

- Request: `GET /admin/posts?type=&search=&page=&limit=20`, with pagination controls from
  `meta`.
- **Each row or card shows:**
  - thumbnail (`image.url`) or a neutral placeholder
  - title
  - type badge
  - created date
  - **total views** (Eye icon + `views`)
  - **❤️ `reactions.heart`** and **👍 `reactions.thumbsUp`**
  - a link icon when `link` is set
  - **Edit** (→ `/admin/blog/:id/edit`) and **Delete** actions
- **Delete:** opens a confirmation dialog ("Delete this update? Its image, reactions and views
  are deleted too."), then `DELETE /admin/posts/:id`. Refresh the list from the server (or remove
  the item using the response `id`) and show a toast.
- **Empty state:** "No updates yet." / "No articles yet." with the create button. If a search
  matches nothing: "No updates match "{search}"."

**Create / Edit form** (one component; the type comes from `?type=` on create and from the
loaded post on edit)

- **Heading:** "Create Update" / "Create Article" / "Edit Update" / "Edit Article".
- **Fields:**
  - **Title** (required, max 200, character counter)
  - **Description** (required, textarea, max 20000; plain text with line breaks kept)
  - **Image** (optional): an image picker with preview, the type and size checks from B4, and an
    upload progress bar
  - **External link URL** (optional, must start with http:// or https://)
- **On edit:**
  - Show the current image with **Replace** and **Remove** buttons. Remove sends
    `removeImage: "true"` on save.
  - Clearing the link field sends `link: ""`.
  - Send only the fields that changed.
- **Validation:** client-side (required fields, URL format, file type and size), and show server
  field errors under the fields.
- **Submit:** button "Publish" (create) or "Save changes" (edit), with a loading state; disabled
  while uploading or saving.
- **Requests:** create is `POST /admin/posts` (FormData with `type`); edit is
  `PATCH /admin/posts/:id`.
- **On success:** a toast, then navigate to `/admin/blog?type=<type>`.
- Warn about unsaved changes when leaving.

### E5. Postings (`/admin/postings`)

**Page**

- Title "Postings".
- Search bar: district name, debounced, in `?search=`.
- **Add Posting** button with a **plus** icon; icon-only below `sm`, with
  `aria-label="Add Posting"`.

**List**

- Request: `GET /admin/districts?search=&page=&limit=50`.
- **Each card shows:** hero image thumbnail, name, "Rajasthan", tenure badge (Current is
  highlighted), designation, tagline, and the photo/initiative counts from `counts`.
- **Actions:** **Edit**, **View page** (opens `/postings/<slug>` in a new tab) and **Delete**.
- **Delete confirmation** text: "Delete {name}? This also deletes its {counts.photos} photos and
  {counts.initiatives} initiatives and all their images. This cannot be undone." Then
  `DELETE /admin/districts/:id` and refresh.
- **Empty state:** "No postings yet. Add the first district."

**Add / Edit Posting form**

The fields, in exactly this order (no other fields, and no State field):

| Field | Input | Rules |
|---|---|---|
| District Name | text | Required, max 80. Duplicate → show the 409 message under the field |
| Set as Current | switch | Helper: "Only one posting can be current. Turning this on makes the current one an earlier posting." |
| Tagline | text | Optional, max 200. Helper: "Shown under the district name on the district page" |
| Post / Designation | text | Required, max 160. Helper: "Shown under the tagline" |
| Description | textarea | Required, max 5000. Helper: "Introduction shown on the district page" |
| Hero Image | image picker | Optional. Preview, progress, B4 checks. On edit: Replace / Remove (`removeImage: "true"`) |

- **Requests:** create is `POST /admin/districts` (FormData; `isCurrent` as `"true"`/`"false"`);
  edit is `PATCH /admin/districts/:id`, sending only the fields that changed.
- **On success:** a toast, then navigate to `/admin/postings`.
- The public site picks up the change on its next fetch, so no other change is needed.

### E6. Photos (`/admin/photos`)

**Page**

- Title "Photos".
- Search bar (title, within the selected district, in `?search=`).
- **Add Photo** button with a **plus** icon; icon-only below `sm`, with
  `aria-label="Add Photo"`.

**District selector**

- Below the search bar, one button per district from `GET /admin/districts?limit=100`, in API
  order. **There is no "All" button.**
- The selected button has `aria-pressed="true"`. It is a horizontally scrollable row on mobile.

**Selected district**

- **Default:** `?district=` if it is valid. Otherwise the district with `isCurrent: true`. If
  none is current, the first district. Write the choice into `?district=` with `replace`.
- If no districts exist, show "Add a posting first. Photos belong to a district." with a link to
  `/admin/postings/new`, and hide the Add Photo button.
- **Changing district** keeps `search` and resets the page to 1.

**List**

- Request: `GET /admin/photos?district=<id>&search=&page=&limit=24`.
- A grid of thumbnails with title and description excerpt, plus **Edit** and **Delete** actions.
  Delete uses a confirmation dialog, then `DELETE /admin/photos/:id`.
- **Empty state:** "No photos for {district.name} yet."

**Add Photo** (`/admin/photos/new?district=<id>`)

- The **Add Photo button passes the currently selected district id** in the URL.
- The form shows the district name read-only ("Adding to: Churu"). It must not offer a different
  district.
- **Fields:**
  - **Image** (required): picker with preview and progress
  - **Title** (required, max 160). Helper: "Shown when a visitor hovers over the photo"
  - **Description** (required, max 2000). Helper: "Shown below the title when the photo is opened"
- **Request:** `POST /admin/photos` (FormData: `district`, `title`, `description`, `image`).
- **On success:** go back to `/admin/photos?district=<same id>`.
- If the `district` query parameter is missing or unknown, show an error with a link back to
  Photos. Never save without a district.

**Edit Photo** (`/admin/photos/:id/edit`)

- Title, description and Replace image (no remove, since a photo needs an image). The district is
  shown read-only.
- **Request:** `PATCH /admin/photos/:id`.
- **On success:** back to `/admin/photos?district=<photo.districtId>`.

### E7. Initiatives (`/admin/initiatives`)

The same pattern as Photos:

- search bar
- **Add Initiative** button with a plus icon (icon-only below `sm`)
- district selector buttons (no "All"; the current posting is selected by default; same rules)
- a list of the selected district's initiatives, with title search:
  `GET /admin/initiatives?district=<id>&search=&page=&limit=24`
- Each row shows the image thumbnail, title and tagline, with Edit and Delete actions.

**Add Initiative** (`/admin/initiatives/new?district=<id>`)

- The district is preserved from the selection and shown read-only.
- **Fields:**
  - **Image** (required). Helper: "Shown in the initiative's detailed popup"
  - **Title** (required, max 160)
  - **Tagline** (required, max 240). Helper: "Short line under the title on the card"
  - **Description** (required, max 10000). Helper: "Full description in the popup"
- **Request:** `POST /admin/initiatives`.
- **On success:** back to `/admin/initiatives?district=<id>`.

**Edit Initiative:** `PATCH /admin/initiatives/:id` with the changed fields and an optional
replacement image.

### E8. My Account (`/admin/account`)

**Change password**

- Fields: Current password, New password, Confirm new password, each with show/hide.
- Show the rules live:
  - at least 10 characters
  - a letter
  - a number
  - a symbol
  - different from the current password
  - the two new passwords match
- **Request:** `PATCH /admin/account/password`, then show the server field errors.
- **On success:** clear the form and show "Password changed. You stay signed in here; other
  browsers were signed out." Do not sign out this session.

**Website theme**

- Two selectable cards, **Light** and **Dark**, each with a small preview of the palette. The
  current value comes from `GET /admin/settings`.
- Selecting one sends `PATCH /admin/settings { theme }` (with a saving state), applies the theme
  to the page immediately, and updates the `as_theme` first-paint hint.
- Note under it: "Applies to every visitor of the website."

### E9. Shared admin UI rules

- Every list has loading skeletons, empty states and error states with **Retry**.
- Every mutation shows a loading state on its button, a success toast and an error message.
  Afterwards the UI updates from the server response or a fresh fetch, never from assumptions.
- **Destructive actions** use a confirmation dialog that names the item.
- **Image picker:**
  - A drop zone or button with a preview.
  - File name and size are shown.
  - Client-side type and size checks (B4).
  - A progress bar from `onUploadProgress`, then "Processing…".
  - On failure, keep all typed text and the chosen file so the admin can retry.
- Forms are keyboard accessible, with labels on every input, `aria-invalid` and
  `aria-describedby` for errors, and the first invalid field focused on submit.
- Responsive from 360 px wide, with no horizontal page scroll.
- Use the existing design tokens (`paper`, `surface`, `ink`, `navy`, `brass`, `deep`, `line`,
  `danger`…) and the existing `Button`, `Card` and `PageHeader` components.

---

## F. Clean-up checklist (all of it must be true)

- `grep -rn "POSTINGS\|postingBySlug\|data/postings\|STOPS" src` → no results.
- No `secure_url`, `public_id`, `static:`, `isPreview`, `preview=1`, `/blogs`, `/gallery`,
  `/admin/site`, `/admin/comments`, `/admin/uploads/signature`, `getSite`, `useSite` or
  `SiteContext` usage remains, other than in redirects of old public URLs.
- No comments, testimonials, drafts, publish toggles, pins, featured flags, videos, documents or
  rich-text editors remain.
- No auth data in `localStorage`/`sessionStorage`. The only localStorage keys are `visitor_id` and
  the `as_theme` first-paint hint.
- No public page shows dummy text or images when the API returns an empty list.
- Creating, editing or deleting anything in the admin is visible on the public site after a
  reload, with no code change or redeploy.

## G. Verify

1. `npm run lint` and `npm run build` pass. Remove unused files, imports and dependencies.
2. Run the site against the backend (`VITE_API_URL=http://localhost:5000/api`; the backend's
   `FRONTEND_URL` must include `http://localhost:5173`). Check in a real browser, at desktop and
   at 375 px:
   - **Login:** wrong password shows an error; the correct one goes to the dashboard; a refresh
     keeps you signed in; logout sends you to `/admin`; the dashboard is blocked while signed out.
   - **Blog:** create an Update without an image; create an Article with an image and a link; the
     toggle and search stay within their type; edit text; replace and remove the image; delete.
     Each change appears on `/writings`.
   - **Reactions and views:** on `/writings/:slug`, heart, switch to thumbs, remove; the counts
     survive a reload; a reload inside 6 hours does not add a view; the admin list shows the views
     and both reaction counts.
   - **Postings:** add a posting with "Set as Current" → it shows as Current on Home, Postings and
     its page, and the previous one shows as Earlier; a duplicate name shows the error; edit;
     replace the hero; delete → its page is a 404 and its photos and initiatives are gone.
   - **Photos:** the current district is preselected; add a photo while another district is
     selected → it appears only under that district, on that district page and in `/gallery`;
     search stays in the district; edit; delete.
   - **Initiatives:** the same checks. The Home page shows only the newest initiative of each
     district; deleting it shows the previous one.
   - **My Account:** a wrong current password and weak passwords are refused; a successful change
     keeps you signed in. Switch the theme to Dark → a different browser (or a private window)
     shows Dark too.
3. Update the e2e tests in `e2e/` to the new flows, or delete the specs for removed features.
   Update `docs/HANDOFF.md` / `docs/DECISIONS.md` for the new data flow.
4. Report what you changed, what you deleted, and anything you could not verify.
