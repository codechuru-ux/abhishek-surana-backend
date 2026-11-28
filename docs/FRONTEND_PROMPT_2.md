# Frontend Round 2 — Uploads, Reactions, Views, Blogs Stats, Live Feed, Empty Districts, Admin Polish

You are working **only inside the FRONTEND project** (React 19 + Vite + react-router-dom 7 +
Tailwind 4 + axios + lucide-react). The backend is a separate Express + MongoDB + Cloudinary API.
It has been updated and tested. **Do not modify the backend, and do not assume its folder is
available.** Section 1 gives the exact API behaviour from the running backend code: do not invent
endpoints, fields or formats.

Inspect the project first: `src/App.jsx`, `src/pages/**`, `src/pages/admin/**`,
`src/components/**` (especially `admin/ContentForm.jsx`, `admin/kit.jsx`, `admin/ui.jsx`,
`feed/ReactionBar.jsx`, `feed/FeedItem.jsx`, `home/WritingsShowcase.jsx`,
`layout/PageNav.jsx`, `postings/*`), `src/services/public.js`, `src/services/admin.js`,
`src/lib/api.js`, `src/lib/visitor.js` and `src/index.css`. Change only what this prompt asks.
Everything else must keep working exactly as it does now:

- every public page, the Home and About heroes, and the local navbars with active-section tracking
- the sticky navbar and its footer boundary
- district listing and detail pages, initiative popups, the gallery and lightboxes
- the responsive layouts, admin authentication and the theme
- all real-data loading

Never add dummy data as a fallback when the API returns an empty result.

---

## 1. Backend facts you must code against

**Base URL:** `import.meta.env.VITE_API_URL` (local `http://localhost:5000/api`; production `/api`
through the Vercel rewrite).

**Every request:** goes through `src/lib/api.js`, which uses `withCredentials: true` and sends the
CSRF token as `X-CSRF-Token` on POST/PUT/PATCH/DELETE. Keep it that way.

**Envelope:**

- success: `{ success: true, message, data }`; lists also have `meta: { page, limit, total, totalPages }`
- error: `{ success: false, message, errors: [{ field, message }], code? }`
- `src/lib/api.js` turns an error into an `Error` with `.status`, `.message` and `.fields`. **Add
  `.code`** (`body?.code`) so upload errors can be told apart.

### 1.1 Uploads (all five image types)

**Endpoints**

| Content | Create | Edit |
|---|---|---|
| Update / Article | `POST /admin/posts` (FormData: `type`, `title`, `description`, `link?`, `image?`) | `PATCH /admin/posts/:id` |
| District hero | `POST /admin/districts` (FormData: `name`, `isCurrent`, `tagline`, `designation`, `description`, `image?`) | `PATCH /admin/districts/:id` |
| Photo | `POST /admin/photos` (FormData: `district`, `title`, `description`, `image` required) | `PATCH /admin/photos/:id` |
| Initiative | `POST /admin/initiatives` (FormData: `district`, `title`, `tagline`, `description`, `image` required) | `PATCH /admin/initiatives/:id` |

**Request rules**

- **The file field is always named `image`.** There is at most one file.
- Booleans are sent as `"true"`/`"false"`.
- **Never set `Content-Type`.** Pass the `FormData` to axios and let the browser add the boundary.
- An edit **without** a new file may be JSON.
- **Removing an image:**
  - posts and districts: send `removeImage: "true"`
  - photos and initiatives: their image is required, so they can only be replaced
- **A file must never be put in JSON** (or appended as a string). The backend refuses an `image`
  that is not a real file with 422 `UPLOAD_NOT_A_FILE`.
- **Accepted files:** JPEG, PNG, WebP, AVIF or GIF, at most **10 MB**. The server checks the real
  bytes.

**Image object** in every response (`image` for posts, photos and initiatives; `heroImage` for
districts):

```json
{ "url": "https://res.cloudinary.com/…/image/upload/v…/personal-site/<posts|districts|photos|initiatives>/<id>.jpg",
  "publicId": "personal-site/…", "width": 1600, "height": 1067, "format": "jpg", "bytes": 245873,
  "uploadedAt": "2026-11-28T08:58:51.000Z" }
```

`url` is permanent https. Display `url`; never display a local `blob:` URL after a save.

**Success:** create answers **201**, edit answers **200**, each with the saved record. The server
answers only **after** Cloudinary has stored the file and MongoDB has saved the record.

**Upload errors** always carry `errors[0].field === "image"` and a `code`:

| Status | `code` | Show to the admin |
|---|---|---|
| 422 | `UPLOAD_EMPTY` | "The selected file is empty. Choose another image." |
| 422 | `UPLOAD_NOT_A_FILE` | (a frontend bug: fix it; never shown in normal use) |
| 422 | `UPLOAD_INVALID_FORM` | the server `message` |
| 415 | `UPLOAD_UNSUPPORTED_TYPE` | "Use a JPEG, PNG, WebP, AVIF or GIF image." |
| 413 | `UPLOAD_TOO_LARGE` | "The image is larger than 10 MB." |
| 400 | `UPLOAD_UNREADABLE` | "The upload was interrupted. Choose the image again." |
| 422 | `UPLOAD_REJECTED` | "This image could not be processed. Save it as JPEG or PNG and try again." |
| 503 | `UPLOAD_NOT_CONFIGURED` | "Image uploads are not set up on the server. Please contact the site administrator." |
| 504 | `UPLOAD_TIMEOUT` | "The upload took too long. Please try again." |
| 502 | `UPLOAD_FAILED` / `UPLOAD_INVALID_RESPONSE` | "The image could not be uploaded. Please try again." |

- A missing required image (photo or initiative) gives 422 with field `image`: "Choose an image to
  upload".
- On **any** error, nothing was created or changed, and an existing image is kept.

**Deletes** return `data.media: { deleted, queued, kept }`. When `queued > 0`, the record is
deleted and the image is removed from storage later. Treat that as success; you may add "(the
image will be removed from storage shortly)" to the toast.

### 1.2 Reactions

- **Request:** `PUT /posts/:id/reaction` with body `{ visitorId, reaction: "heart" | "thumbsUp" | null }`.
- **Response:** `data: { postId, reactions: { heart, thumbsUp }, myReaction }`.
- **Stored values:** the backend's second reaction is stored as **`"thumbsUp"`**. Keep sending
  exactly `"thumbsUp"`, and read `reactions.thumbsUp`, but **display it with a lightbulb icon**
  (lucide `Lightbulb`) and the label **"Insightful"**.
- **Rules:** one reaction per visitor per post. Sending the same reaction again changes nothing,
  sending the other one switches, and `null` removes it.
- **Errors:** 422 (invalid), 404 (post deleted), 429 (60 per 5 minutes).
- **`myReaction`** is also included in `GET /posts`, `GET /posts/:slug` and `GET /posts/latest`
  (they all take `?visitorId=`).

### 1.3 Views

- **Blogs page (list):** `POST /posts/views` with body `{ visitorId, postIds: [id, …] }`
  (1–50 ids). It returns
  `data: { views: [{ postId, views, counted }], missing: [ids that no longer exist] }`.
- **Detail page or popup:** `POST /posts/:id/view` with body `{ visitorId }`. It returns
  `data: { postId, views, counted }`.
- **De-duplication:** both share one window. A visitor is counted at most once per post per
  **6 hours**. Inside the window `counted` is `false` and `views` is unchanged.
- **`views`** in each response is the persisted total. Display it; never add 1 yourself.

### 1.4 Blog statistics and latest

- `GET /posts/stats` returns `data: { updates, articles, total }`, counted from the posts that
  exist (there are no drafts).
- `GET /posts/latest?visitorId=` returns `data: { update: Post | null, article: Post | null }`:
  the single newest of each type. Either may be `null`.
- The Post object is
  `{ id, type, title, slug, description, image, link, views, reactions: { heart, thumbsUp }, createdAt, updatedAt, myReaction }`.

### 1.5 District page

- `GET /districts/:slug` returns the district with `sections`, `counts` and `overview`:
  - `sections` is **always** `["overview", "initiatives", "photos"]`
  - `counts` is `{ photos, initiatives }` (0 = empty)
  - `overview` is `{ districtName, state, designation, tagline, description, tenure }`
- `GET /districts/:slug/initiatives` and `GET /districts/:slug/photos` answer **200 with
  `data: []`** for an empty district (`meta.total: 0`). Only an unknown slug is a 404.

---

## 2. Tasks

### A. Image uploads: verify and fix every form

Check each of these, in order:

- Create Update
- Create Article
- Edit Update/Article
- Add/Edit Posting (hero)
- Add/Edit Photo
- Add/Edit Initiative

For each one, read the code path end to end: form → `ContentForm` → `services/admin.js` →
`lib/api.js`.

**Request**

- `toFormData` appends the `File` object itself under `image`; never `JSON.stringify` it, and
  never use `file.name` or a preview URL in its place.
- Text fields are strings, and booleans `"true"`/`"false"`.
- No `Content-Type` header is set anywhere for these requests: not in an axios default, an
  interceptor or a per-request option.
- A create **always** sends FormData. An edit sends FormData when a new file is chosen, and JSON
  otherwise (with `removeImage: "true"` to remove an image from a post or posting).

**Before submit**

- Show an image preview from `URL.createObjectURL(file)`, and revoke it on change and on unmount.
- Check the type and size in the browser (type
  `image/jpeg,image/png,image/webp,image/avif,image/gif`, size ≤ 10 MB). Show the errors under the
  field and block submit.

**While submitting**

- Disable every input and both buttons.
- Show a progress bar from `onUploadProgress`, then "Processing…" at 100 % until the response
  arrives.
- Keep the button label meaningful: "Publishing…" / "Saving…".

**Success** only when the response is 201/200 with the saved record:

- Show a toast, then navigate as the page does today.
- The list and detail must show **`image.url` / `heroImage.url` from the response or a refetch**,
  never the local preview.

**Failure**

- Show the message for the `code` (table in 1.1) under the image field, plus an alert with the
  message.
- **Do not navigate and do not show a success toast.**
- Keep all typed text and the chosen file, so the admin can retry.
- If the error is about the file (`UPLOAD_*` except `UPLOAD_NOT_CONFIGURED`/`UPLOAD_TIMEOUT`/
  `UPLOAD_FAILED`), clear the chosen file and its preview. A stale preview must not suggest the
  image was saved.

**Editing**

- Load and show the existing image (`url`) with **Replace** and, where allowed (posts and
  postings), **Remove**.
- After saving, show the image returned by the server.

**Public display:** every public image uses the stored Cloudinary `url` (with an optional
`/upload/f_auto,q_auto,w_<n>/` transformation). It must still load after a refresh and a browser
restart.

### B. Public reactions (`components/feed/ReactionBar.jsx`)

**Buttons**

- **Heart** (lucide `Heart`, value `"heart"`, label "Love").
- **Lightbulb** (lucide `Lightbulb`, value `"thumbsUp"`, label "Insightful").
- Replace the `ThumbsUp` icon everywhere it is used for this reaction.
- Each button shows its count (`reactions.heart`, `reactions.thumbsUp`) and has
  `aria-pressed={myReaction === value}` and an accessible label with the count.

**Click behaviour**

- An unselected reaction sends it.
- The selected one sends `null`.
- The other one switches.
- While a request is pending, disable both buttons (`aria-busy`) so a double click cannot send
  twice.
- **Counts and the selected state come from the response.** You may show the selected style
  immediately, but roll it back if the request fails.

**Animation** (CSS keyframes in `src/index.css`, ≈300–500 ms, transform/opacity only)

- **Heart:** a scale pop (1 → 1.3 → 1) plus a soft brand-coloured glow ring that fades out, and
  4–6 tiny particles bursting outward.
- **Lightbulb:** a "switch-on" pop: scale plus a warm brass glow (`--color-brass`) and a short
  ray flicker.
- The selected state stays clearly visible: a filled icon tint and the button background in the
  site palette (`brass-soft` / `danger-soft`-like tones from the existing tokens).
- Under `@media (prefers-reduced-motion: reduce)`, skip the motion and keep only the colour
  change.

**Errors**

- On failure, show a small inline message ("Couldn't save your reaction. Try again.") and restore
  the previous state; the buttons stay usable for a retry.
- On 429, show "Please wait a moment."

The bar is used on cards and on detail pages: keep it responsive (≥ 44 px tap targets).

### C. Blog views (eye icon)

**Blogs page (`src/pages/Writings.jsx` and its feed hook)**

- After a page of cards has rendered, call **`POST /posts/views` once** with the ids of exactly
  those cards (Updates or Articles, depending on the toggle).
- On "Load more" or infinite scroll, call it once for **only the newly shown ids**.
- Keep a module-level `Set` of ids already sent in this browser tab. Never send an id twice per tab
  (the server also de-duplicates for 6 hours). Rerenders, StrictMode double effects, toggle
  switches and search changes must not resend.
  - Implement it in a small hook, e.g. `useTrackViews(items)`, with the effect keyed on the new
    ids.
  - Guard against StrictMode by adding the ids to the `Set` **before** sending.
- Update each card's `views` from the response (`views[].views`). Ignore `missing` ids. On error,
  keep the old numbers silently.

**Detail page (`WritingPage.jsx`) and any Update popup:** call `POST /posts/:id/view` once after
the content renders (the same `Set` guard), and show the returned `views`.

**Never** increase a count on the client without the server's number.

### D. District pages with no content (`src/pages/DistrictPage.jsx`)

**Local navbar**

- Always render it, with **Overview, Initiatives, Photos** (from `district.sections`, which is
  always all three).
- It must not be hidden or shortened when the district is empty. Keep the sticky behaviour and the
  footer boundary.

**Overview**

- Build it only from `overview` and the hero fields, as a set of attractive cards in the site
  style:
  - a **District** card (`districtName`, `state`)
  - a **Tagline** card (omit it when the tagline is empty)
  - a **Post / Designation** card (`designation`)
  - a **Tenure** card ("Current posting" / "Earlier posting" from `tenure`)
  - an **About the district** card (`description`, keeping its line breaks)
- Use icons (MapPin, Quote, BadgeCheck, CalendarClock, BookOpen) and the existing tokens. The grid
  is 1 column on mobile and 2–3 columns on desktop.
- **No invented facts, numbers or achievements.**

**Empty sections**

- **Initiatives:** when `counts.initiatives === 0`, or the list returns `[]`, keep the section and
  its heading and show a tasteful empty state: an icon plus **"Yet to be uploaded"**, with a short
  line such as "Initiatives from this posting will appear here."
- **Photos:** when empty, show **"Photos coming soon"** in the same style.
- These are empty-state messages, not placeholder content: no fake cards or images.
- When content exists, render the existing initiative cards, popups and photo grid exactly as
  today. New items added in the admin appear on the next load.

### E. Super Admin sidebar (`src/pages/admin/AdminApp.jsx`)

**Order:** keep the six items in this order: Dashboard, My Blog, Postings, Photos, Initiatives,
My Account.

**Desktop**

- Make the sidebar `aside` a full-height column: `sticky top-0 h-svh flex flex-col`, with the nav
  list in a `flex-1 overflow-y-auto` area.
- Put **View Site** and **Sign Out** in a footer block with `mt-auto` (keeping its border-top), so
  it sits at the very bottom of the viewport-height sidebar whether the page is short or long.
- The actions must never overlap the nav items. On short screens the nav list scrolls inside its
  area.

**Mobile drawer:** the same column layout at full drawer height, with the actions pinned at the
bottom and the nav list scrollable.

### F. Consistent, professional create/edit forms

Applies to: Create/Edit Update, Create/Edit Article, Add/Edit Posting, Add/Edit Photo, Add/Edit
Initiative, and My Account (password form and theme cards).

Give every form one shared layout (extend `components/admin/ContentForm.jsx` / `kit.jsx`):

- **Container:** a page header with a title and a short helper line, and the form in a card with a
  max width of about 720 px.
- **Fields:** a label above each field, with a **"Required"** or **"Optional"** tag next to it,
  helper text below in muted colour, and a character counter where there is a max length. Spacing
  is a consistent 20–24 px between fields.
- **Input types:** `type="url"` for links, `textarea` for descriptions (auto-height, min 5 rows), a
  switch for "Set as Current", and password inputs with show/hide.
- **Image field:** a drop zone plus a "Choose image" button, the preview with file name and size
  (or the current image on edit), Replace/Remove, the progress bar, and the error text.
- **Validation:** inline under each field (`aria-invalid`, `aria-describedby`). Focus the first
  invalid field on submit. Show the server field errors in the same place.
- **Actions:**
  - right-aligned primary submit ("Publish" / "Save changes") and secondary **Cancel** (back to
    the list, with the unsaved-changes guard)
  - on edit pages, a **Delete** action with a confirmation dialog naming the item (posting
    deletion warns that its photos and initiatives are deleted too)
  - on mobile, the buttons are full width, primary first
- **Consistency:** the same typography, buttons and tokens everywhere.
- **Keep** every existing field, its meaning, the required/optional rules and the backend calls.
  Do not add or remove fields.

### G. Home page Live Feed

- In the Home page's **Blogs** section (`id="home-blogs"`, which renders the sub-sections "Live
  Feed" and "Blogs"; see `components/home/WritingsShowcase.jsx`), **remove the "Blogs"
  sub-section entirely**, including its heading, cards and fetch. Keep **Live Feed**.
- **Data:** Live Feed calls **`GET /posts/latest`** once and shows exactly **two** items: the
  latest **Update** and the latest **Article**, each labelled with its type. Each card shows the
  title, date, image (if any), a description excerpt, views and the reaction bar, and links to
  `/writings/<slug>`.
- **Empty states:** if `update` is `null`, show a small empty-state card ("No updates yet") in its
  place. If `article` is `null`, show "No articles yet". The other item is still shown.
- Do not fetch or show more posts here. The home local navbar keeps its "Blogs" item.
- **Do not change the main Blogs page here.**

### H. Blogs page: two statistics cards (`src/pages/Writings.jsx`)

- **Do not change** the existing Updates/Articles listing, search, toggle or cards in any way.
- **Add a right-hand aside** in the currently empty space next to the `max-w-3xl` content column
  (from `lg` up). It has two stacked cards:
  1. **Total Articles**, with the count from `GET /posts/stats` → `articles`
  2. **Total Updates**, with the count from `updates`
- **Card design:** an icon (FileText / PenLine), a large tabular number, a label, and a subtle
  brass accent. Show skeletons while loading. On error, show "—" with a retry icon button.
- **Refetching:** call `GET /posts/stats` when the page loads (and when it regains focus). A
  refresh after admin changes shows the new numbers.

**Sticky behaviour, tied to the local navbar**

- Put the content column and the aside in one grid wrapper that is a **sibling directly after the
  `PageNav`**, inside the same parent that ends before the footer. Both sticky elements then share
  one containing block and stop at the same footer boundary.
- Make the aside's inner wrapper `position: sticky` with
  `top: var(--page-nav-height)`, where `--page-nav-height` is the measured height of the sticky
  bar.
  - `PageNav` sets the variable with a `ResizeObserver` on its bar, on `document.documentElement`
    or on the shared parent.
- The aside starts flush below the bar in normal flow. It therefore reaches its sticky offset at
  **exactly the scroll position where the navbar sticks**, and both then move as one.
- Use no separate scroll listener or threshold. Use the same transition and z-order as the bar
  (the cards sit below the bar), with no layout shift: reserve the card heights.
- Both stop before the footer and never overlap it or the content.
- **Mobile and tablet (< `lg`):** render the two cards as a compact two-column row between the
  page heading and the listing, not sticky. Do not change the listing layout.

---

## 3. Testing (run all of it, against the real backend)

1. Run `npm run lint` and `npm run build`; both must pass.
2. Start the backend and the site (`VITE_API_URL=http://localhost:5000/api`), and sign in to
   `/admin`.
3. **Uploads (all five types):**
   - Create an Update with an image and an Article with an image, add a Posting with a hero image,
     a Photo and an Initiative.
   - For each, confirm that the success toast appears only after the response, the list shows the
     Cloudinary URL (`res.cloudinary.com`), and the public page shows the image after a hard
     refresh and after closing and reopening the browser.
   - Edit each one: replace the image (the new image shows; the old URL is gone from the page).
     Remove the image on a post and on a posting.
   - **Failures:**
     - choose a `.pdf` renamed to `.png` → a type error and no record
     - choose a file over 10 MB → a size error, blocked in the browser
     - stop the backend mid-submit → a network error, no success, and the form is kept
   - Watch the Network tab: the requests are `multipart/form-data; boundary=…` with an `image` file
     part, never JSON with an `image` key.
4. **Reactions:** heart → its animation, count +1 and selected; switch to the lightbulb → the counts
   move. Click again → removed. A fast double click sends one request. Reload → the state and
   counts persist. With the network offline → an error and a retry works. Reduced motion → no
   animation.
5. **Views:** open `/writings` → one `POST /posts/views` with the shown ids, and the eye counts
   increase by 1 for a new visitor. Reload → `counted: false`, no increase. Load more → one call
   with only the new ids. Toggle Updates/Articles back and forth → no repeated calls for seen ids.
   The admin list shows the same totals.
6. **Empty district:** add a posting with no initiatives or photos and open it. The navbar shows
   Overview / Initiatives / Photos, the Overview cards are filled from the posting, and the empty
   states say "Yet to be uploaded" / "Photos coming soon". Add a photo and an initiative in the
   admin, reload, and they appear.
7. **Sidebar:** on a short page and a long page, on desktop and in the mobile drawer, View Site and
   Sign Out stay at the very bottom and never overlap the nav.
8. **Forms:** every create/edit page has the same layout, Required/Optional tags, validation,
   previews, loading states, Cancel, and Delete confirmations.
9. **Home Live Feed:** exactly one Update and one Article. Delete all articles → "No articles yet"
   while the update still shows. The old "Blogs" sub-section is gone.
10. **Blogs stats:** the numbers match `GET /posts/stats`. Create or delete a post, refresh, and the
    numbers update. While scrolling, the cards start sticking at the same moment as the local
    navbar, move with it without flicker, and stop above the footer. Below `lg` they are a static
    row.
11. **Viewports:** check desktop (1440), tablet (834) and mobile (375): no horizontal scroll, and
    no overlap with the footer.
12. **Report:** list what changed, the files touched, and anything you could not verify.
