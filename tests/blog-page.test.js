import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp } from "./helpers.js";

let ctx;
before(async () => {
  ctx = await startApp();
});
after(() => ctx.stop());

const create = (type, title) =>
  ctx.api.admin
    .post("/api/admin/posts", { type, title, description: `${title} text` })
    .then((r) => r.body.data);
const pause = () => new Promise((resolve) => setTimeout(resolve, 15));
const visitor = (n) => `blogs-page-visitor-${n}-0000`;

test("with no content: zero statistics and empty latest items", async () => {
  const stats = await ctx.api.get("/api/posts/stats");
  assert.equal(stats.status, 200);
  assert.deepEqual(stats.body.data, { updates: 0, articles: 0, total: 0 });
  const latest = await ctx.api.get("/api/posts/latest");
  assert.equal(latest.status, 200);
  assert.deepEqual(latest.body.data, { update: null, article: null });
});

test("latest returns exactly one newest Update and one newest Article, chosen independently", async () => {
  await create("update", "Old update");
  await pause();
  const article = await create("article", "Only article");
  await pause();
  const update = await create("update", "New update");
  const res = await ctx.api.get(`/api/posts/latest?visitorId=${visitor(1)}`);
  assert.equal(res.body.data.update.id, update.id);
  assert.equal(res.body.data.article.id, article.id);
  assert.equal(res.body.data.update.myReaction, null);
  assert.ok(!Array.isArray(res.body.data.update));
});

test("latest falls back to null for a type whose posts were all deleted", async () => {
  const articles = (await ctx.api.admin.get("/api/admin/posts?type=article")).body.data;
  for (const a of articles) await ctx.api.admin.delete(`/api/admin/posts/${a.id}`);
  const res = await ctx.api.get("/api/posts/latest");
  assert.equal(res.body.data.article, null);
  assert.ok(res.body.data.update);
});

test("statistics follow creates and deletes", async () => {
  await create("article", "Article one");
  await create("article", "Article two");
  assert.deepEqual((await ctx.api.get("/api/posts/stats")).body.data, { updates: 2, articles: 2, total: 4 });
  const doomed = await create("update", "Temporary");
  assert.equal((await ctx.api.get("/api/posts/stats")).body.data.updates, 3);
  await ctx.api.admin.delete(`/api/admin/posts/${doomed.id}`);
  assert.deepEqual((await ctx.api.get("/api/posts/stats")).body.data, { updates: 2, articles: 2, total: 4 });
});

test("a post titled like a fixed path does not hide that path", async () => {
  const post = await create("update", "Stats");
  assert.equal(post.slug, "stats-2");
  assert.equal((await ctx.api.get("/api/posts/stats")).body.data.updates, 3);
  assert.equal((await ctx.api.get("/api/posts/stats-2")).body.data.id, post.id);
});

test("loading the Blogs page counts one view for each card shown, once per visitor", async () => {
  const page = (await ctx.api.get("/api/posts?type=update&limit=2")).body.data;
  const postIds = page.map((p) => p.id);

  const first = await ctx.api.post("/api/posts/views", { visitorId: visitor(1), postIds });
  assert.equal(first.status, 200);
  assert.equal(first.body.data.views.length, 2);
  for (const item of first.body.data.views) {
    assert.equal(item.counted, true);
    assert.equal(item.views, page.find((p) => p.id === item.postId).views + 1);
  }
  assert.deepEqual(first.body.data.missing, []);

  // A refresh within the window counts nothing new.
  const again = await ctx.api.post("/api/posts/views", { visitorId: visitor(1), postIds });
  assert.ok(again.body.data.views.every((item) => !item.counted));
  // Another visitor counts.
  const other = await ctx.api.post("/api/posts/views", { visitorId: visitor(2), postIds });
  assert.ok(other.body.data.views.every((item) => item.counted));

  // Posts not on that page are untouched, and the admin sees the persisted totals.
  const all = (await ctx.api.admin.get("/api/admin/posts?type=update&limit=50")).body.data;
  for (const post of all) {
    assert.equal(post.views, postIds.includes(post.id) ? page.find((p) => p.id === post.id).views + 2 : 0);
  }
});

test("the batch and the single view endpoint share one de-duplication window", async () => {
  const post = await create("article", "Shared window");
  await ctx.api.post(`/api/posts/${post.id}/view`, { visitorId: visitor(3) });
  const res = await ctx.api.post("/api/posts/views", { visitorId: visitor(3), postIds: [post.id, post.id] });
  assert.deepEqual(res.body.data.views, [{ postId: post.id, views: 1, counted: false }]);
});

test("batch views validate input and report unknown ids", async () => {
  const known = (await ctx.api.get("/api/posts?type=update&limit=1")).body.data[0].id;
  const res = await ctx.api.post("/api/posts/views", {
    visitorId: visitor(4),
    postIds: [known, "64b000000000000000000000"],
  });
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.missing, ["64b000000000000000000000"]);
  for (const body of [
    { visitorId: visitor(4), postIds: [] },
    { visitorId: visitor(4), postIds: ["nope"] },
    { visitorId: visitor(4), postIds: Array(51).fill(known) },
    { postIds: [known] },
  ]) {
    assert.equal((await ctx.api.post("/api/posts/views", body)).status, 422);
  }
});
