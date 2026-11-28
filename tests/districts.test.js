import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, png, jpeg, districtFields } from "./helpers.js";

let ctx;
before(async () => {
  ctx = await startApp();
});
after(() => ctx.stop());

const create = (overrides = {}, file = png()) =>
  ctx.api.admin.postForm("/api/admin/districts", districtFields(overrides), file);
const currentCount = () =>
  ctx.mongoose.connection.db.collection("districts").countDocuments({ isCurrent: true });

test("a posting is created with state Rajasthan, a slug and its hero image", async () => {
  const res = await create({ isCurrent: "true" });
  assert.equal(res.status, 201, res.text);
  const d = res.body.data;
  assert.equal(d.name, "Churu");
  assert.equal(d.slug, "churu");
  assert.equal(d.state, "Rajasthan");
  assert.equal(d.isCurrent, true);
  assert.equal(d.tenure, "Current");
  assert.equal(d.tagline, "समृद्ध चूरू, विकसित चूरू");
  assert.match(d.heroImage.publicId, /^personal-site\/districts\//);
  assert.deepEqual(d.counts, { photos: 0, initiatives: 0 });
});

test("the state cannot be set by the client", async () => {
  const res = await create({ name: "Sikar", state: "Gujarat" });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.state, "Rajasthan");
});

test("duplicate districts are refused, whatever the case or spacing", async () => {
  for (const name of ["Churu", "churu", "  CHURU  "]) {
    const res = await create({ name });
    assert.equal(res.status, 409, name);
    assert.equal(res.body.errors[0].field, "name");
  }
  assert.equal(await ctx.mongoose.connection.db.collection("districts").countDocuments({ slug: "churu" }), 1);
});

test("a duplicate is refused before anything is uploaded", async () => {
  const uploads = ctx.cloud.uploads.length;
  await create({ name: "Churu" });
  assert.equal(ctx.cloud.uploads.length, uploads);
});

test("required fields and unusable names are refused", async () => {
  const missing = await ctx.api.admin.postForm("/api/admin/districts", { name: "Jaipur" }, png());
  assert.equal(missing.status, 422);
  assert.deepEqual(missing.body.errors.map((e) => e.field).sort(), ["description", "designation"]);
  assert.equal((await create({ name: "चूरू" })).status, 422);
  assert.equal((await create({ name: "Current" })).status, 422);
  assert.equal((await create({ name: "Ajmer", isCurrent: "maybe" })).status, 422);
});

test("the hero image is optional", async () => {
  const res = await ctx.api.admin.postForm("/api/admin/districts", districtFields({ name: "Chomu" }));
  assert.equal(res.status, 201);
  assert.equal(res.body.data.heroImage, null);
});

test("setting a new current posting switches the old one to Earlier", async () => {
  const jodhpur = (await create({ name: "Jodhpur", isCurrent: "true" })).body.data;
  assert.equal(jodhpur.isCurrent, true);
  assert.equal(await currentCount(), 1);
  const churu = (await ctx.api.get("/api/districts/churu")).body.data;
  assert.equal(churu.isCurrent, false);
  assert.equal(churu.tenure, "Earlier");

  // And back, by editing.
  const res = await ctx.api.admin.patch(`/api/admin/districts/${churu.id}`, { isCurrent: true });
  assert.equal(res.body.data.isCurrent, true);
  assert.equal(await currentCount(), 1);
  assert.equal((await ctx.api.get("/api/districts/current")).body.data.slug, "churu");
});

test("simultaneous requests never leave two current postings", async () => {
  const names = ["Bikaner", "Barmer", "Bharatpur", "Bundi", "Banswara"];
  const created = await Promise.all(names.map((name) => create({ name }, null)));
  await Promise.all(
    created.map((res) => ctx.api.admin.patch(`/api/admin/districts/${res.body.data.id}`, { isCurrent: true }))
  );
  assert.equal(await currentCount(), 1);
});

test("the database itself refuses a second current posting", async () => {
  const db = ctx.mongoose.connection.db.collection("districts");
  await assert.rejects(() => db.updateMany({}, { $set: { isCurrent: true } }), { code: 11000 });
});

test("turning off current leaves no current posting and promotes nothing", async () => {
  const current = (await ctx.api.get("/api/districts/current")).body.data;
  const res = await ctx.api.admin.patch(`/api/admin/districts/${current.id}`, { isCurrent: "false" });
  assert.equal(res.body.data.tenure, "Earlier");
  assert.equal(await currentCount(), 0);
  const none = await ctx.api.get("/api/districts/current");
  assert.equal(none.status, 200);
  assert.equal(none.body.data, null);
});

test("editing keeps the slug, refuses a duplicate name, and keeps unchanged fields", async () => {
  const churu = (await ctx.api.get("/api/districts/churu")).body.data;
  const res = await ctx.api.admin.patchForm(`/api/admin/districts/${churu.id}`, { tagline: "New tagline" });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.tagline, "New tagline");
  assert.equal(res.body.data.designation, churu.designation);
  assert.equal(res.body.data.heroImage.publicId, churu.heroImage.publicId);

  const renamed = await ctx.api.admin.patch(`/api/admin/districts/${churu.id}`, { name: "Churu District" });
  assert.equal(renamed.body.data.name, "Churu District");
  assert.equal(renamed.body.data.slug, "churu");
  assert.equal(
    (await ctx.api.admin.patch(`/api/admin/districts/${churu.id}`, { name: "Jodhpur" })).status,
    409
  );
  assert.equal(
    (await ctx.api.admin.patch(`/api/admin/districts/${churu.id}`, { designation: "" })).status,
    422
  );
});

test("replacing the hero image swaps the Cloudinary asset safely", async () => {
  const churu = (await ctx.api.get("/api/districts/churu")).body.data;
  const res = await ctx.api.admin.patchForm(`/api/admin/districts/${churu.id}`, {}, jpeg());
  assert.notEqual(res.body.data.heroImage.publicId, churu.heroImage.publicId);
  assert.ok(ctx.cloud.destroyed.includes(churu.heroImage.publicId));
  assert.ok(ctx.cloud.live.has(res.body.data.heroImage.publicId));
});

test("public list gives posting cards with the current one first", async () => {
  const churu = (await ctx.api.get("/api/districts/churu")).body.data;
  await ctx.api.admin.patch(`/api/admin/districts/${churu.id}`, { isCurrent: true });
  const res = await ctx.api.get("/api/districts");
  assert.equal(res.status, 200);
  assert.equal(res.body.data[0].slug, "churu");
  for (const card of res.body.data) {
    assert.equal(card.state, "Rajasthan");
    assert.ok(["Current", "Earlier"].includes(card.tenure));
    assert.equal(card.tenure === "Current", card.isCurrent);
  }
  assert.equal(res.body.data.filter((card) => card.isCurrent).length, 1);
});

test("the district page has hero fields, the Overview and its sections", async () => {
  const res = await ctx.api.get("/api/districts/CHURU");
  assert.equal(res.status, 200);
  const page = res.body.data;
  assert.deepEqual(Object.keys(page.overview).sort(), [
    "description",
    "designation",
    "districtName",
    "state",
    "tagline",
    "tenure",
  ]);
  // A new district with nothing in it still has its whole page structure.
  assert.deepEqual(page.sections, ["overview", "initiatives", "photos"]);
  assert.deepEqual(page.counts, { photos: 0, initiatives: 0 });
  for (const section of ["photos", "initiatives"]) {
    const empty = await ctx.api.get(`/api/districts/churu/${section}`);
    assert.equal(empty.status, 200);
    assert.deepEqual(empty.body.data, []);
    assert.deepEqual(empty.body.meta, { page: 1, limit: 24, total: 0, totalPages: 1 });
  }
  assert.equal((await ctx.api.get("/api/districts/nowhere")).status, 404);
});

test("admin search by district name, with counts", async () => {
  const res = await ctx.api.admin.get("/api/admin/districts?search=bi");
  assert.deepEqual(
    res.body.data.map((d) => d.name),
    ["Bikaner"]
  );
  assert.ok(res.body.meta.total >= 1);
  assert.deepEqual(res.body.data[0].counts, { photos: 0, initiatives: 0 });
});

test("deleting a district removes its photos, initiatives and every image", async () => {
  const d = (await create({ name: "Mount Abu" })).body.data;
  const photo = (
    await ctx.api.admin.postForm(
      "/api/admin/photos",
      { district: d.id, title: "Lake", description: "Nakki" },
      png()
    )
  ).body.data;
  const initiative = (
    await ctx.api.admin.postForm(
      "/api/admin/initiatives",
      { district: d.id, title: "Clean lake", tagline: "t", description: "d" },
      png()
    )
  ).body.data;

  const res = await ctx.api.admin.delete(`/api/admin/districts/${d.id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, {
    id: d.id,
    deleted: true,
    slug: "mount-abu",
    removed: { photos: 1, initiatives: 1 },
    media: { deleted: 3, queued: 0, kept: 0 },
  });
  for (const publicId of [d.heroImage.publicId, photo.image.publicId, initiative.image.publicId]) {
    assert.ok(ctx.cloud.destroyed.includes(publicId), publicId);
  }
  const db = ctx.mongoose.connection.db;
  const ref = new ctx.mongoose.Types.ObjectId(d.id);
  assert.equal(await db.collection("photos").countDocuments({ district: ref }), 0);
  assert.equal(await db.collection("initiatives").countDocuments({ district: ref }), 0);
  assert.equal((await ctx.api.get("/api/districts/mount-abu")).status, 404);
  assert.ok(!(await ctx.api.get("/api/districts")).body.data.some((x) => x.id === d.id));
  assert.ok(!(await ctx.api.get("/api/photos")).body.data.some((x) => x.id === photo.id));
});

test("deleting the current posting leaves no current posting", async () => {
  const d = (await create({ name: "Pali", isCurrent: "true" }, null)).body.data;
  await ctx.api.admin.delete(`/api/admin/districts/${d.id}`);
  assert.equal(await currentCount(), 0);
  assert.equal((await ctx.api.get("/api/districts/current")).body.data, null);
});

test("admin district routes require the session", async () => {
  assert.equal((await ctx.api.get("/api/admin/districts")).status, 401);
  assert.equal((await ctx.api.post("/api/admin/districts", districtFields({ name: "Tonk" }))).status, 401);
});
