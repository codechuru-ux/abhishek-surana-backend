import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, png, jpeg } from "./helpers.js";

let ctx;
before(async () => {
  ctx = await startApp();
});
after(() => ctx.stop());

const visitor = (n) => `visitor-${String(n).padStart(8, "0")}-abcdef`;
const create = (fields, file) => ctx.api.admin.postForm("/api/admin/posts", fields, file);

/* ---------- Create ---------- */

test("an Update with only a title and description is created and is public at once", async () => {
  const res = await create({
    type: "update",
    title: "Morning review",
    description: "Met the block officers.",
  });
  assert.equal(res.status, 201);
  const post = res.body.data;
  assert.equal(post.type, "update");
  assert.equal(post.slug, "morning-review");
  assert.equal(post.image, null);
  assert.equal(post.link, null);
  assert.equal(post.views, 0);
  assert.deepEqual(post.reactions, { heart: 0, thumbsUp: 0 });
  assert.match(post.createdAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);

  const pub = await ctx.api.get("/api/posts?type=update");
  assert.equal(pub.status, 200);
  assert.ok(pub.body.data.some((item) => item.id === post.id));
  assert.equal((await ctx.api.get(`/api/posts/${post.slug}`)).body.data.title, "Morning review");
});

test("an Article with an image and a link stores the Cloudinary url and public id", async () => {
  const res = await create(
    {
      type: "article",
      title: "Water for every village",
      description: "Long text",
      link: "https://example.org/report",
    },
    jpeg()
  );
  assert.equal(res.status, 201, res.text);
  const { image, link } = res.body.data;
  assert.equal(link, "https://example.org/report");
  assert.match(image.publicId, /^personal-site\/posts\//);
  assert.match(image.url, /^https:\/\/res\.cloudinary\.com\/test-cloud\/image\/upload\//);
  assert.equal(image.width, 1200);
  const stored = await ctx.mongoose.connection.db.collection("posts").findOne({ slug: res.body.data.slug });
  assert.equal(stored.image.publicId, image.publicId);
  assert.equal(stored.image.url, image.url);
});

test("missing or invalid fields are refused with field errors and nothing is stored", async () => {
  const before = await ctx.mongoose.connection.db.collection("posts").countDocuments();
  const cases = [
    [{ type: "update", description: "no title" }, "title"],
    [{ type: "update", title: "No description" }, "description"],
    [{ type: "story", title: "x", description: "y" }, "type"],
    [{ type: "update", title: "x", description: "y", link: "javascript:alert(1)" }, "link"],
    [{ type: "update", title: "x", description: "y", link: "not a url" }, "link"],
    [{ type: "update", title: "   ", description: "y" }, "title"],
  ];
  for (const [fields, field] of cases) {
    const res = await create(fields);
    assert.equal(res.status, 422, JSON.stringify(fields));
    assert.ok(
      res.body.errors.some((e) => e.field === field),
      JSON.stringify(res.body.errors)
    );
  }
  assert.equal(await ctx.mongoose.connection.db.collection("posts").countDocuments(), before);
});

test("JSON bodies work for posts without an image", async () => {
  const res = await ctx.api.admin.post("/api/admin/posts", {
    type: "article",
    title: "Plain JSON",
    description: "Body",
  });
  assert.equal(res.status, 201);
  assert.equal(res.body.data.type, "article");
});

/* ---------- List and search ---------- */

test("lists are per type, newest first, paginated, and search stays inside the type", async () => {
  await create({ type: "update", title: "Health camp in Sardarshahar", description: "d" });
  await create({ type: "article", title: "Health systems that work", description: "d" });

  const updates = await ctx.api.admin.get("/api/admin/posts?type=update&search=health");
  assert.equal(updates.status, 200);
  assert.deepEqual(
    updates.body.data.map((p) => [p.type, p.title]),
    [["update", "Health camp in Sardarshahar"]]
  );
  const articles = await ctx.api.admin.get("/api/admin/posts?type=article&search=HEALTH");
  assert.deepEqual(
    articles.body.data.map((p) => p.title),
    ["Health systems that work"]
  );

  const paged = await ctx.api.admin.get("/api/admin/posts?type=update&limit=1&page=2");
  assert.equal(paged.body.data.length, 1);
  assert.equal(paged.body.meta.page, 2);
  assert.equal(paged.body.meta.limit, 1);
  assert.ok(paged.body.meta.total >= 2);
  assert.equal(paged.body.meta.totalPages, paged.body.meta.total);

  const all = (await ctx.api.admin.get("/api/admin/posts?type=update")).body.data;
  const times = all.map((p) => Date.parse(p.createdAt));
  assert.deepEqual(
    times,
    [...times].sort((a, b) => b - a)
  );

  // The default type is "update".
  assert.ok((await ctx.api.get("/api/posts")).body.data.every((p) => p.type === "update"));
  // Regex characters in the search are plain text.
  assert.equal((await ctx.api.admin.get("/api/admin/posts?type=update&search=.*")).body.data.length, 0);
});

test("invalid list parameters are refused", async () => {
  for (const query of ["type=story", "page=0", "limit=500", "page=abc"]) {
    assert.equal((await ctx.api.admin.get(`/api/admin/posts?${query}`)).status, 422, query);
  }
});

/* ---------- Edit ---------- */

test("editing changes only the fields that were sent", async () => {
  const { body } = await create(
    { type: "update", title: "Original", description: "Original text", link: "https://a.example" },
    png()
  );
  const id = body.data.id;
  const res = await ctx.api.admin.patchForm(`/api/admin/posts/${id}`, { title: "Renamed" });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.title, "Renamed");
  assert.equal(res.body.data.description, "Original text");
  assert.equal(res.body.data.link, "https://a.example");
  assert.equal(res.body.data.image.publicId, body.data.image.publicId);
  assert.equal(res.body.data.slug, "original", "the address does not change");

  const cleared = await ctx.api.admin.patch(`/api/admin/posts/${id}`, { link: "" });
  assert.equal(cleared.body.data.link, null);
  const changed = await ctx.api.admin.patch(`/api/admin/posts/${id}`, { link: "https://b.example/x" });
  assert.equal(changed.body.data.link, "https://b.example/x");
  assert.equal((await ctx.api.admin.patch(`/api/admin/posts/${id}`, { title: "" })).status, 422);
});

test("replacing an image deletes the old asset only after the new one is saved", async () => {
  const { body } = await create({ type: "article", title: "With picture", description: "d" }, png());
  const old = body.data.image.publicId;
  const res = await ctx.api.admin.patchForm(`/api/admin/posts/${body.data.id}`, {}, jpeg());
  assert.equal(res.status, 200);
  assert.notEqual(res.body.data.image.publicId, old);
  assert.ok(ctx.cloud.destroyed.includes(old));
  assert.ok(!ctx.cloud.destroyed.includes(res.body.data.image.publicId));
});

test("removing an image deletes its asset", async () => {
  const { body } = await create({ type: "update", title: "Remove my picture", description: "d" }, png());
  const res = await ctx.api.admin.patchForm(`/api/admin/posts/${body.data.id}`, { removeImage: "true" });
  assert.equal(res.body.data.image, null);
  assert.ok(ctx.cloud.destroyed.includes(body.data.image.publicId));
});

test("a failed replacement upload keeps the existing image", async () => {
  const { body } = await create({ type: "update", title: "Keep my picture", description: "d" }, png());
  ctx.cloud.failUpload = true;
  const res = await ctx.api.admin.patchForm(`/api/admin/posts/${body.data.id}`, { title: "Changed" }, png());
  ctx.cloud.failUpload = false;
  assert.equal(res.status, 502);
  const after = (await ctx.api.admin.get(`/api/admin/posts/${body.data.id}`)).body.data;
  assert.equal(after.image.publicId, body.data.image.publicId);
  assert.equal(after.title, "Keep my picture");
  assert.ok(!ctx.cloud.destroyed.includes(body.data.image.publicId));
});

test("unknown and malformed ids answer 404 and 422", async () => {
  assert.equal((await ctx.api.admin.get("/api/admin/posts/64b000000000000000000000")).status, 404);
  assert.equal((await ctx.api.admin.get("/api/admin/posts/not-an-id")).status, 422);
  assert.equal(
    (await ctx.api.admin.patch("/api/admin/posts/64b000000000000000000000", { title: "x" })).status,
    404
  );
  assert.equal((await ctx.api.get("/api/posts/no-such-post")).status, 404);
});

/* ---------- Reactions ---------- */

test("visitors react with a heart or thumbs up, once each, and can change or remove it", async () => {
  const { body } = await create({ type: "update", title: "React to me", description: "d" });
  const id = body.data.id;
  const react = (n, reaction) =>
    ctx.api.put(`/api/posts/${id}/reaction`, { visitorId: visitor(n), reaction });

  assert.deepEqual((await react(1, "heart")).body.data.reactions, { heart: 1, thumbsUp: 0 });
  // The same reaction again is not counted twice.
  const again = await react(1, "heart");
  assert.equal(again.status, 200);
  assert.deepEqual(again.body.data.reactions, { heart: 1, thumbsUp: 0 });
  assert.equal(again.body.data.myReaction, "heart");

  await react(2, "thumbsUp");
  await react(3, "thumbsUp");
  // Switching moves the count.
  const switched = await react(1, "thumbsUp");
  assert.deepEqual(switched.body.data.reactions, { heart: 0, thumbsUp: 3 });
  const removed = await react(2, null);
  assert.deepEqual(removed.body.data.reactions, { heart: 0, thumbsUp: 2 });
  assert.equal(removed.body.data.myReaction, null);

  const totals = await ctx.api.get(`/api/posts/${id}/reactions?visitorId=${visitor(3)}`);
  assert.deepEqual(totals.body.data, {
    postId: id,
    reactions: { heart: 0, thumbsUp: 2 },
    myReaction: "thumbsUp",
  });

  // Persisted: the admin list and the public list show the same totals.
  const admin = (await ctx.api.admin.get("/api/admin/posts?type=update&search=React to me")).body.data[0];
  assert.deepEqual(admin.reactions, { heart: 0, thumbsUp: 2 });
  const pub = (await ctx.api.get(`/api/posts?type=update&search=React&visitorId=${visitor(1)}`)).body.data[0];
  assert.equal(pub.myReaction, "thumbsUp");
});

test("simultaneous reactions from one visitor still count once", async () => {
  const { body } = await create({ type: "update", title: "Race", description: "d" });
  await Promise.all(
    Array.from({ length: 6 }, () =>
      ctx.api.put(`/api/posts/${body.data.id}/reaction`, { visitorId: visitor(9), reaction: "heart" })
    )
  );
  const totals = await ctx.api.get(`/api/posts/${body.data.id}/reactions`);
  assert.deepEqual(totals.body.data.reactions, { heart: 1, thumbsUp: 0 });
});

test("reactions are validated and never expose visitor ids", async () => {
  const { body } = await create({ type: "update", title: "Validate reactions", description: "d" });
  const url = `/api/posts/${body.data.id}/reaction`;
  assert.equal((await ctx.api.put(url, { visitorId: visitor(1), reaction: "love" })).status, 422);
  assert.equal((await ctx.api.put(url, { visitorId: "short", reaction: "heart" })).status, 422);
  assert.equal((await ctx.api.put(url, { reaction: "heart" })).status, 422);
  assert.equal(
    (
      await ctx.api.put("/api/posts/64b000000000000000000000/reaction", {
        visitorId: visitor(1),
        reaction: "heart",
      })
    ).status,
    404
  );
  await ctx.api.put(url, { visitorId: visitor(77), reaction: "heart" });
  const stored = await ctx.mongoose.connection.db.collection("postreactions").findOne({});
  assert.ok(!JSON.stringify(stored).includes(visitor(77)), "only a hash of the visitor id is stored");
  const pub = await ctx.api.get(`/api/posts/${body.data.slug}?visitorId=${visitor(77)}`);
  assert.ok(!pub.text.includes(visitor(77)));
});

/* ---------- Views ---------- */

test("views count once per visitor inside the window, and every visitor counts", async () => {
  const { body } = await create({ type: "article", title: "Count my views", description: "d" });
  const view = (n) => ctx.api.post(`/api/posts/${body.data.id}/view`, { visitorId: visitor(n) });

  const first = await view(1);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body.data, { postId: body.data.id, views: 1, counted: true });
  // Refreshing does not inflate the count.
  assert.deepEqual((await view(1)).body.data, { postId: body.data.id, views: 1, counted: false });
  await Promise.all([view(2), view(2), view(3)]);
  assert.equal((await view(4)).body.data.views, 4);

  // Opening the post (GET) never counts by itself.
  await ctx.api.get(`/api/posts/${body.data.slug}`);
  const admin = (await ctx.api.admin.get(`/api/admin/posts/${body.data.id}`)).body.data;
  assert.equal(admin.views, 4);
});

test("after the window has passed the same visitor counts again", async () => {
  const { body } = await create({ type: "article", title: "Come back later", description: "d" });
  await ctx.api.post(`/api/posts/${body.data.id}/view`, { visitorId: visitor(5) });
  await ctx.mongoose.connection.db
    .collection("postviews")
    .updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const again = await ctx.api.post(`/api/posts/${body.data.id}/view`, { visitorId: visitor(5) });
  assert.deepEqual(again.body.data, { postId: body.data.id, views: 2, counted: true });
  assert.equal((await ctx.api.post(`/api/posts/${body.data.id}/view`, {})).status, 422);
});

/* ---------- Delete ---------- */

test("deleting a post removes it, its image, reactions and view records", async () => {
  const { body } = await create({ type: "update", title: "Short lived", description: "d" }, png());
  const { id, slug, image } = body.data;
  await ctx.api.put(`/api/posts/${id}/reaction`, { visitorId: visitor(1), reaction: "heart" });
  await ctx.api.post(`/api/posts/${id}/view`, { visitorId: visitor(1) });

  const res = await ctx.api.admin.delete(`/api/admin/posts/${id}`);
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data, {
    id,
    deleted: true,
    type: "update",
    media: { deleted: 1, queued: 0, kept: 0 },
  });
  assert.ok(ctx.cloud.destroyed.includes(image.publicId));

  const db = ctx.mongoose.connection.db;
  const postId = new ctx.mongoose.Types.ObjectId(id);
  assert.equal(await db.collection("postreactions").countDocuments({ post: postId }), 0);
  assert.equal(await db.collection("postviews").countDocuments({ post: postId }), 0);
  assert.equal((await ctx.api.get(`/api/posts/${slug}`)).status, 404);
  assert.ok(!(await ctx.api.get("/api/posts?type=update&limit=50")).body.data.some((p) => p.id === id));
  assert.equal((await ctx.api.admin.delete(`/api/admin/posts/${id}`)).status, 404);
});

/* ---------- Auth ---------- */

test("every admin post route requires the session", async () => {
  const anon = [
    ctx.api.get("/api/admin/posts"),
    ctx.api.post("/api/admin/posts", { type: "update", title: "x", description: "y" }),
  ];
  for (const res of await Promise.all(anon)) assert.equal(res.status, 401);
});
