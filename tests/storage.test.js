import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, png, districtFields } from "./helpers.js";

/*
 * Runs on a standalone MongoDB (no transactions), so the fallback paths are
 * covered too; the other test files use a replica set like Atlas.
 */
let ctx;
before(async () => {
  ctx = await startApp({ replSet: false });
});
after(() => ctx.stop());

test("everything still works without transactions", async () => {
  const a = (
    await ctx.api.admin.postForm("/api/admin/districts", districtFields({ name: "Ajmer", isCurrent: "true" }))
  ).body.data;
  const b = (
    await ctx.api.admin.postForm("/api/admin/districts", districtFields({ name: "Alwar", isCurrent: "true" }))
  ).body.data;
  assert.equal(b.isCurrent, true);
  assert.equal((await ctx.api.get("/api/districts/ajmer")).body.data.isCurrent, false);
  await Promise.all(
    [a, b, a, b].map((d) => ctx.api.admin.patch(`/api/admin/districts/${d.id}`, { isCurrent: true }))
  );
  assert.equal(
    await ctx.mongoose.connection.db.collection("districts").countDocuments({ isCurrent: true }),
    1
  );

  const post = (
    await ctx.api.admin.post("/api/admin/posts", { type: "update", title: "No txn", description: "d" })
  ).body.data;
  const visitorId = "standalone-visitor-0001";
  await ctx.api.put(`/api/posts/${post.id}/reaction`, { visitorId, reaction: "heart" });
  await ctx.api.post(`/api/posts/${post.id}/view`, { visitorId });
  const deleted = await ctx.api.admin.delete(`/api/admin/posts/${post.id}`);
  assert.equal(deleted.status, 200);
  assert.equal(await ctx.mongoose.connection.db.collection("postreactions").countDocuments(), 0);

  await ctx.api.admin.postForm(
    "/api/admin/photos",
    { district: a.id, title: "Fort", description: "d" },
    png()
  );
  const removed = await ctx.api.admin.delete(`/api/admin/districts/${a.id}`);
  assert.deepEqual(removed.body.data.removed, { photos: 1, initiatives: 0 });
  assert.equal(await ctx.mongoose.connection.db.collection("photos").countDocuments(), 0);
});

test("a failed Cloudinary deletion is queued and retried until it succeeds", async () => {
  const { MediaService } = await import("../src/services/media.service.js");
  const district = (await ctx.api.admin.postForm("/api/admin/districts", districtFields({ name: "Kota" })))
    .body.data;
  const photo = (
    await ctx.api.admin.postForm(
      "/api/admin/photos",
      { district: district.id, title: "River", description: "d" },
      png()
    )
  ).body.data;

  ctx.cloud.failDestroy = true;
  const res = await ctx.api.admin.delete(`/api/admin/photos/${photo.id}`);
  assert.equal(res.status, 200, "the database delete succeeds even when Cloudinary fails");
  assert.equal((await ctx.api.admin.get(`/api/admin/photos/${photo.id}`)).status, 404);
  const queue = ctx.mongoose.connection.db.collection("assetcleanups");
  assert.equal((await queue.findOne({ publicId: photo.image.publicId })).attempts, 1);

  ctx.cloud.failDestroy = false;
  await queue.updateMany({}, { $set: { nextAttemptAt: new Date(0) } });
  const run = await MediaService.retryPending();
  assert.equal(run.deleted, 1);
  assert.ok(ctx.cloud.destroyed.includes(photo.image.publicId));
  assert.equal(await queue.countDocuments(), 0);
});

test("an asset still referenced by a document is never deleted", async () => {
  const { MediaService } = await import("../src/services/media.service.js");
  const district = (
    await ctx.api.admin.postForm("/api/admin/districts", districtFields({ name: "Udaipur" }), png())
  ).body.data;
  await MediaService.discard(district.heroImage.publicId);
  assert.ok(!ctx.cloud.destroyed.includes(district.heroImage.publicId));
  await MediaService.discard("someone-else/folder/image");
  assert.ok(
    !ctx.cloud.destroyed.includes("someone-else/folder/image"),
    "assets outside the folder are left alone"
  );
});

test("data survives an application restart (a new connection to the same database)", async () => {
  const uri = ctx.mongoose.connection.client.s.url;
  const before = await ctx.api.get("/api/districts");
  await ctx.mongoose.disconnect();
  await ctx.mongoose.connect(uri);
  const after = await ctx.api.get("/api/districts");
  assert.equal(after.status, 200);
  assert.deepEqual(after.body.data, before.body.data);
  assert.ok(after.body.data.some((d) => d.slug === "udaipur"));
});

test("errors never leak internals", async () => {
  const res = await ctx.api.admin.get("/api/admin/posts/not-an-id");
  assert.equal(res.status, 422);
  assert.deepEqual(Object.keys(res.body).sort(), ["errors", "message", "success"]);
  const unknown = await ctx.api.get("/api/nothing-here");
  assert.equal(unknown.status, 404);
  assert.equal(unknown.body.success, false);
});
