import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, png, jpeg, fakePng, districtFields } from "./helpers.js";

let ctx;
let churu;
let bikaner;
let chomu;

before(async () => {
  ctx = await startApp();
  const make = async (fields) =>
    (await ctx.api.admin.postForm("/api/admin/districts", districtFields(fields))).body.data;
  bikaner = await make({ name: "Bikaner" });
  churu = await make({ name: "Churu", isCurrent: "true" });
  chomu = await make({ name: "Chomu" });
});
after(() => ctx.stop());

const addPhoto = (district, title, file = png()) =>
  ctx.api.admin.postForm(
    "/api/admin/photos",
    { district: district.id, title, description: `About ${title}` },
    file
  );
const addInitiative = (district, title, file = png()) =>
  ctx.api.admin.postForm(
    "/api/admin/initiatives",
    { district: district.id, title, tagline: `${title} tagline`, description: `${title} in detail` },
    file
  );
const pause = () => new Promise((resolve) => setTimeout(resolve, 15));

/* ---------- Photos ---------- */

test("a photo is saved for exactly the district it was added to", async () => {
  const res = await addPhoto(churu, "Sethani ka Johara");
  assert.equal(res.status, 201, res.text);
  const photo = res.body.data;
  assert.equal(photo.districtId, churu.id);
  assert.deepEqual(photo.district, { id: churu.id, slug: "churu", name: "Churu", isCurrent: true });
  assert.equal(photo.title, "Sethani ka Johara");
  assert.equal(photo.description, "About Sethani ka Johara");
  assert.match(photo.image.publicId, /^personal-site\/photos\//);
  const stored = await ctx.mongoose.connection.db.collection("photos").findOne({});
  assert.equal(String(stored.district), churu.id);
  assert.equal(stored.districtSlug, "churu");
});

test("a photo needs an image, a title, a description and a real district", async () => {
  const before = await ctx.mongoose.connection.db.collection("photos").countDocuments();
  const noImage = await ctx.api.admin.postForm("/api/admin/photos", {
    district: churu.id,
    title: "t",
    description: "d",
  });
  assert.equal(noImage.status, 422);
  assert.equal(noImage.body.errors[0].field, "image");
  const noTitle = await ctx.api.admin.postForm(
    "/api/admin/photos",
    { district: churu.id, description: "d" },
    png()
  );
  assert.equal(noTitle.status, 422);
  const unknown = await ctx.api.admin.postForm(
    "/api/admin/photos",
    { district: "64b000000000000000000000", title: "t", description: "d" },
    png()
  );
  assert.equal(unknown.status, 422);
  assert.equal(unknown.body.errors[0].field, "district");
  const badId = await ctx.api.admin.postForm(
    "/api/admin/photos",
    { district: "x", title: "t", description: "d" },
    png()
  );
  assert.equal(badId.status, 422);
  assert.equal(await ctx.mongoose.connection.db.collection("photos").countDocuments(), before);
});

test("only real images within the size limit are accepted", async () => {
  const uploads = ctx.cloud.uploads.length;
  const spoofed = await addPhoto(churu, "Spoofed", fakePng());
  assert.equal(spoofed.status, 415);
  const pdf = await addPhoto(churu, "Pdf", {
    name: "a.pdf",
    type: "application/pdf",
    buffer: Buffer.from("%PDF-1.4"),
  });
  assert.equal(pdf.status, 415);
  const huge = await addPhoto(churu, "Huge", { ...png(), buffer: Buffer.alloc(2 * 1024 * 1024, 0x89) });
  assert.equal(huge.status, 413);
  const wrongField = await ctx.api.admin
    .postForm("/api/admin/photos", { district: churu.id, title: "t", description: "d" })
    .attach("photo", png().buffer, { filename: "a.png", contentType: "image/png" });
  assert.equal(wrongField.status, 422);
  assert.equal(ctx.cloud.uploads.length, uploads, "nothing reached Cloudinary");
});

test("a failed upload creates no record", async () => {
  const before = await ctx.mongoose.connection.db.collection("photos").countDocuments();
  ctx.cloud.failUpload = true;
  const res = await addPhoto(churu, "Will fail");
  ctx.cloud.failUpload = false;
  assert.equal(res.status, 502);
  assert.equal(await ctx.mongoose.connection.db.collection("photos").countDocuments(), before);
});

test("photos are listed per district, newest first, and search stays in that district", async () => {
  await addPhoto(churu, "Camel festival");
  await pause();
  await addPhoto(churu, "Desert sunset");
  await addPhoto(bikaner, "Camel research centre");

  const list = await ctx.api.admin.get(`/api/admin/photos?district=${churu.id}`);
  assert.equal(list.status, 200);
  assert.ok(list.body.data.every((p) => p.districtId === churu.id));
  assert.equal(list.body.data[0].title, "Desert sunset");

  const search = await ctx.api.admin.get(`/api/admin/photos?district=${churu.id}&search=camel`);
  assert.deepEqual(
    search.body.data.map((p) => p.title),
    ["Camel festival"]
  );
  const paged = await ctx.api.admin.get(`/api/admin/photos?district=${churu.id}&limit=1&page=2`);
  assert.equal(paged.body.data.length, 1);
  assert.equal(paged.body.meta.totalPages, paged.body.meta.total);

  assert.equal((await ctx.api.admin.get("/api/admin/photos")).status, 422, "a district is required");
  assert.equal((await ctx.api.admin.get("/api/admin/photos?district=64b000000000000000000000")).status, 404);
});

test("the Gallery and the district Photos section read the same records", async () => {
  const gallery = (await ctx.api.get("/api/photos?limit=60")).body.data;
  const district = (await ctx.api.get("/api/districts/churu/photos?limit=60")).body.data;
  const admin = (await ctx.api.admin.get(`/api/admin/photos?district=${churu.id}&limit=60`)).body.data;
  const ids = (list) => list.map((p) => p.id).sort();
  assert.deepEqual(ids(district), ids(admin));
  assert.deepEqual(ids(gallery.filter((p) => p.districtSlug === "churu")), ids(district));
  assert.ok(gallery.some((p) => p.districtSlug === "bikaner"));
  const filtered = (await ctx.api.get("/api/photos?district=bikaner")).body.data;
  assert.ok(filtered.length > 0 && filtered.every((p) => p.districtSlug === "bikaner"));
  assert.equal((await ctx.api.get("/api/photos?district=nowhere")).status, 404);
  const page = (await ctx.api.get("/api/districts/churu")).body.data;
  assert.ok(page.sections.includes("photos"));
});

test("editing a photo changes title, description or image and keeps its district", async () => {
  const photo = (await addPhoto(churu, "Before edit")).body.data;
  const res = await ctx.api.admin.patchForm(
    `/api/admin/photos/${photo.id}`,
    { title: "After edit", district: bikaner.id },
    jpeg()
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.data.title, "After edit");
  assert.equal(res.body.data.description, "About Before edit");
  assert.equal(res.body.data.districtId, churu.id, "a photo cannot be moved by the client");
  assert.ok(ctx.cloud.destroyed.includes(photo.image.publicId));
  assert.ok(ctx.cloud.live.has(res.body.data.image.publicId));
  assert.equal((await ctx.api.admin.patch(`/api/admin/photos/${photo.id}`, { description: "" })).status, 422);
});

test("deleting a photo removes it everywhere along with its image", async () => {
  const photo = (await addPhoto(churu, "Delete me")).body.data;
  const res = await ctx.api.admin.delete(`/api/admin/photos/${photo.id}`);
  assert.deepEqual(res.body.data, {
    id: photo.id,
    deleted: true,
    districtId: churu.id,
    media: { deleted: 1, queued: 0, kept: 0 },
  });
  assert.ok(ctx.cloud.destroyed.includes(photo.image.publicId));
  assert.ok(!(await ctx.api.get("/api/photos?limit=60")).body.data.some((p) => p.id === photo.id));
  assert.equal((await ctx.api.admin.get(`/api/admin/photos/${photo.id}`)).status, 404);
});

/* ---------- Initiatives ---------- */

test("an initiative is saved for its district with all four fields and a slug", async () => {
  const res = await addInitiative(churu, "Code Churu");
  assert.equal(res.status, 201, res.text);
  const item = res.body.data;
  assert.equal(item.districtId, churu.id);
  assert.equal(item.districtSlug, "churu");
  assert.equal(item.slug, "code-churu");
  assert.equal(item.tagline, "Code Churu tagline");
  assert.equal(item.description, "Code Churu in detail");
  assert.match(item.image.publicId, /^personal-site\/initiatives\//);
  // The same title in another district gets the same slug there.
  assert.equal((await addInitiative(bikaner, "Code Churu")).body.data.slug, "code-churu");
  assert.equal((await addInitiative(churu, "Code Churu")).body.data.slug, "code-churu-2");
});

test("an initiative needs an image, title, tagline and description", async () => {
  const noImage = await ctx.api.admin.postForm("/api/admin/initiatives", {
    district: churu.id,
    title: "t",
    tagline: "t",
    description: "d",
  });
  assert.equal(noImage.status, 422);
  const noTagline = await ctx.api.admin.postForm(
    "/api/admin/initiatives",
    { district: churu.id, title: "t", description: "d" },
    png()
  );
  assert.equal(noTagline.status, 422);
  assert.equal(noTagline.body.errors[0].field, "tagline");
});

test("initiatives are listed and searched per district, and open by slug", async () => {
  await addInitiative(churu, "Laptops for Students");
  const list = await ctx.api.admin.get(`/api/admin/initiatives?district=${churu.id}&search=laptop`);
  assert.deepEqual(
    list.body.data.map((i) => i.title),
    ["Laptops for Students"]
  );
  const pub = await ctx.api.get("/api/districts/churu/initiatives");
  assert.ok(pub.body.data.every((i) => i.districtSlug === "churu"));
  const one = await ctx.api.get("/api/districts/churu/initiatives/laptops-for-students");
  assert.equal(one.status, 200);
  assert.equal(one.body.data.title, "Laptops for Students");
  assert.equal((await ctx.api.get("/api/districts/bikaner/initiatives/laptops-for-students")).status, 404);
});

test("the Home endpoint returns exactly the latest initiative of each district", async () => {
  await pause();
  const newestChuru = (await addInitiative(churu, "EduHack Hackathon")).body.data;
  await pause();
  const newestBikaner = (await addInitiative(bikaner, "Camel Dairy")).body.data;

  const res = await ctx.api.get("/api/initiatives/latest");
  assert.equal(res.status, 200);
  const items = res.body.data;
  const slugs = items.map((i) => i.district.slug);
  assert.equal(new Set(slugs).size, slugs.length, "at most one per district");
  assert.deepEqual(slugs, ["churu", "bikaner"], "current posting first; Chomu has none and is left out");
  assert.equal(items[0].id, newestChuru.id);
  assert.equal(items[1].id, newestBikaner.id);
  assert.equal(items[0].district.tenure, "Current");
  assert.ok(!slugs.includes(chomu.slug));
});

test("deleting the latest initiative makes the previous one the latest", async () => {
  const latest = (await ctx.api.get("/api/initiatives/latest")).body.data.find(
    (i) => i.district.slug === "churu"
  );
  await ctx.api.admin.delete(`/api/admin/initiatives/${latest.id}`);
  assert.ok(ctx.cloud.destroyed.includes(latest.image.publicId));
  const next = (await ctx.api.get("/api/initiatives/latest")).body.data.find(
    (i) => i.district.slug === "churu"
  );
  assert.notEqual(next.id, latest.id);
  assert.equal(next.title, "Laptops for Students");
  assert.ok(
    !(await ctx.api.get("/api/districts/churu/initiatives")).body.data.some((i) => i.id === latest.id)
  );
});

test("editing an initiative keeps unchanged fields and replaces the image safely", async () => {
  const item = (await addInitiative(chomu, "Clean Chomu")).body.data;
  const res = await ctx.api.admin.patchForm(
    `/api/admin/initiatives/${item.id}`,
    { tagline: "Cleaner every day" },
    jpeg()
  );
  assert.equal(res.status, 200);
  assert.equal(res.body.data.tagline, "Cleaner every day");
  assert.equal(res.body.data.title, "Clean Chomu");
  assert.equal(res.body.data.slug, "clean-chomu");
  assert.ok(ctx.cloud.destroyed.includes(item.image.publicId));
});

test("admin photo and initiative routes require the session", async () => {
  for (const url of [
    `/api/admin/photos?district=${churu.id}`,
    `/api/admin/initiatives?district=${churu.id}`,
  ]) {
    assert.equal((await ctx.api.get(url)).status, 401);
  }
});

test("single-record admin reads and the sitemap return what the contract documents", async () => {
  const district = await ctx.api.admin.get(`/api/admin/districts/${churu.id}`);
  assert.equal(district.status, 200);
  assert.equal(district.body.data.slug, "churu");
  assert.ok(district.body.data.counts.photos > 0);

  const initiative = (await ctx.api.admin.get(`/api/admin/initiatives?district=${churu.id}`)).body.data[0];
  const one = await ctx.api.admin.get(`/api/admin/initiatives/${initiative.id}`);
  assert.equal(one.status, 200);
  assert.equal(one.body.data.id, initiative.id);

  const sitemap = (await ctx.api.get("/api/sitemap")).body.data;
  assert.deepEqual(Object.keys(sitemap).sort(), ["districts", "initiatives", "posts"]);
  assert.ok(sitemap.districts.some((d) => d.slug === "churu" && d.updatedAt));
  assert.ok(sitemap.initiatives.every((i) => i.slug && i.districtSlug));
});
