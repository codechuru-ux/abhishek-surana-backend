import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startApp, png, jpeg, districtFields } from "./helpers.js";

/*
 * The upload pipeline with Cloudinary simulated: every failure kind, and the
 * compensation when MongoDB fails after a successful upload. The real
 * Cloudinary round trip is in cloudinary.live.test.js.
 */
let ctx;
let district;
before(async () => {
  ctx = await startApp();
  district = (await ctx.api.admin.postForm("/api/admin/districts", districtFields())).body.data;
});
after(() => ctx.stop());

const count = (name) => ctx.mongoose.connection.db.collection(name).countDocuments();
const createPost = (file) =>
  ctx.api.admin.postForm(
    "/api/admin/posts",
    { type: "update", title: "Upload test", description: "d" },
    file
  );

const failWith = async (error, request) => {
  ctx.cloud.failUpload = error;
  try {
    return await request();
  } finally {
    ctx.cloud.failUpload = false;
  }
};

test("every content type stores its own Cloudinary image in its own collection and folder", async () => {
  const cases = [
    ["posts", "/api/admin/posts", { type: "update", title: "Update image", description: "d" }, "posts"],
    ["posts", "/api/admin/posts", { type: "article", title: "Article image", description: "d" }, "posts"],
    ["districts", "/api/admin/districts", districtFields({ name: "Jhunjhunu" }), "districts"],
    ["photos", "/api/admin/photos", { district: district.id, title: "Photo", description: "d" }, "photos"],
    [
      "initiatives",
      "/api/admin/initiatives",
      { district: district.id, title: "Initiative", tagline: "t", description: "d" },
      "initiatives",
    ],
  ];
  for (const [collection, url, fields, folder] of cases) {
    const res = await ctx.api.admin.postForm(url, fields, jpeg());
    assert.equal(res.status, 201, `${url}: ${res.text}`);
    const image = res.body.data.image ?? res.body.data.heroImage;
    assert.match(image.publicId, new RegExp(`^personal-site/${folder}/`));
    assert.match(image.url, /^https:\/\//);
    assert.ok(image.uploadedAt);
    const stored = await ctx.mongoose.connection.db
      .collection(collection)
      .findOne({ _id: new ctx.mongoose.Types.ObjectId(res.body.data.id) });
    const storedImage = stored.image ?? stored.heroImage;
    assert.equal(storedImage.publicId, image.publicId);
    assert.equal(storedImage.url, image.url);
    assert.ok(
      !("buffer" in storedImage) && !JSON.stringify(stored).includes("base64"),
      "no binary in MongoDB"
    );
  }
});

test("an empty file is refused before Cloudinary is contacted", async () => {
  const uploads = ctx.cloud.uploads.length;
  const res = await createPost({ name: "empty.png", type: "image/png", buffer: Buffer.alloc(0) });
  assert.equal(res.status, 422);
  assert.equal(res.body.code, "UPLOAD_EMPTY");
  assert.equal(res.body.errors[0].field, "image");
  assert.equal(ctx.cloud.uploads.length, uploads);
});

test("an image sent as text (a serialised File object) is refused, not silently dropped", async () => {
  const before = await count("posts");
  const asText = await ctx.api.admin.postForm("/api/admin/posts", {
    type: "update",
    title: "Lost image",
    description: "d",
    image: "[object File]",
  });
  assert.equal(asText.status, 422);
  assert.equal(asText.body.code, "UPLOAD_NOT_A_FILE");
  const asJson = await ctx.api.admin.post("/api/admin/posts", {
    type: "update",
    title: "Lost image",
    description: "d",
    image: {},
  });
  assert.equal(asJson.status, 422);
  assert.equal(asJson.body.code, "UPLOAD_NOT_A_FILE");
  assert.equal(await count("posts"), before);
});

test("wrong type and oversized files carry stable error codes", async () => {
  const pdf = await createPost({
    name: "a.pdf",
    type: "application/pdf",
    buffer: Buffer.from("%PDF-1.7 ..."),
  });
  assert.equal(pdf.status, 415);
  assert.equal(pdf.body.code, "UPLOAD_UNSUPPORTED_TYPE");
  const renamed = await createPost({
    name: "a.png",
    type: "image/png",
    buffer: Buffer.from("not really a png!!"),
  });
  assert.equal(renamed.status, 415);
  assert.equal(renamed.body.code, "UPLOAD_UNSUPPORTED_TYPE");
  const huge = await createPost({ ...png(), buffer: Buffer.alloc(2 * 1024 * 1024, 7) });
  assert.equal(huge.status, 413);
  assert.equal(huge.body.code, "UPLOAD_TOO_LARGE");
});

test("Cloudinary failures map to safe, specific answers and nothing is saved", async () => {
  const before = await count("posts");
  const cases = [
    [{ http_code: 401, message: "cloud_name mismatch" }, 503, "UPLOAD_NOT_CONFIGURED"],
    [{ http_code: 401, message: "Invalid api_key 123" }, 503, "UPLOAD_NOT_CONFIGURED"],
    [{ http_code: 499, name: "TimeoutError", message: "Request Timeout" }, 504, "UPLOAD_TIMEOUT"],
    [{ http_code: 400, message: "Invalid image file" }, 422, "UPLOAD_REJECTED"],
    [{ http_code: 500, message: "Internal error" }, 502, "UPLOAD_FAILED"],
    [new Error("socket hang up"), 502, "UPLOAD_FAILED"],
  ];
  for (const [error, status, code] of cases) {
    const res = await failWith(error, () => createPost(png()));
    assert.equal(res.status, status, JSON.stringify(error));
    assert.equal(res.body.code, code);
    assert.doesNotMatch(res.text, /api_key|cloud_name|secret|stack|at \w+ \(/i, "no internals in the answer");
  }
  assert.equal(await count("posts"), before);
});

test("an unusable Cloudinary response is refused and creates nothing", async () => {
  const before = await count("photos");
  for (const badResult of [
    { public_id: "personal-site/photos/x" },
    { public_id: "personal-site/photos/x", secure_url: "http://insecure.example/x.png" },
    {
      public_id: "elsewhere/x",
      secure_url: "https://res.cloudinary.com/test-cloud/image/upload/elsewhere/x.png",
    },
  ]) {
    ctx.cloud.badResult = badResult;
    const res = await ctx.api.admin.postForm(
      "/api/admin/photos",
      { district: district.id, title: "Bad", description: "d" },
      png()
    );
    ctx.cloud.badResult = null;
    assert.equal(res.status, 502);
    assert.equal(res.body.code, "UPLOAD_INVALID_RESPONSE");
  }
  assert.equal(await count("photos"), before);
});

test("when MongoDB fails after the upload, the new asset is deleted again", async () => {
  const { Post } = await import("../src/models/Post.js");
  const original = Post.create;
  Post.create = async () => {
    throw new Error("simulated write failure");
  };
  let res;
  try {
    res = await createPost(png());
  } finally {
    Post.create = original;
  }
  assert.equal(res.status, 500);
  const uploaded = ctx.cloud.uploads.at(-1);
  assert.ok(ctx.cloud.destroyed.includes(uploaded), "the orphan upload was removed");
  assert.doesNotMatch(res.text, /simulated write failure/);
});

test("a failed database update during replacement keeps the old image and drops the new one", async () => {
  const created = (await createPost(png())).body.data;
  const { Post } = await import("../src/models/Post.js");
  const original = Post.findOneAndUpdate;
  Post.findOneAndUpdate = () => {
    throw new Error("simulated update failure");
  };
  let res;
  try {
    res = await ctx.api.admin.patchForm(`/api/admin/posts/${created.id}`, {}, jpeg());
  } finally {
    Post.findOneAndUpdate = original;
  }
  assert.equal(res.status, 500);
  const replacement = ctx.cloud.uploads.at(-1);
  assert.ok(ctx.cloud.destroyed.includes(replacement));
  assert.ok(!ctx.cloud.destroyed.includes(created.image.publicId));
  const after = (await ctx.api.admin.get(`/api/admin/posts/${created.id}`)).body.data;
  assert.equal(after.image.publicId, created.image.publicId);
});

test("repeated uploads each get their own asset and the last replacement wins", async () => {
  const created = (await createPost(png())).body.data;
  const seen = [created.image.publicId];
  for (let i = 0; i < 3; i++) {
    const res = await ctx.api.admin.patchForm(`/api/admin/posts/${created.id}`, {}, png());
    seen.push(res.body.data.image.publicId);
  }
  assert.equal(new Set(seen).size, 4);
  for (const old of seen.slice(0, -1)) assert.ok(ctx.cloud.destroyed.includes(old));
  assert.ok(ctx.cloud.live.has(seen.at(-1)));
});

test("a deletion that Cloudinary fails is reported as queued, not as done", async () => {
  const created = (await createPost(png())).body.data;
  ctx.cloud.failDestroy = true;
  const res = await ctx.api.admin.delete(`/api/admin/posts/${created.id}`);
  ctx.cloud.failDestroy = false;
  assert.equal(res.status, 200);
  assert.deepEqual(res.body.data.media, { deleted: 0, queued: 1, kept: 0 });
  assert.equal(await count("assetcleanups"), 1);
});

test("health reports the image storage state without details", async () => {
  const health = (await ctx.api.get("/api/health")).body.data;
  assert.ok(["ok", "unchecked", "misconfigured", "rejected", "unreachable"].includes(health.imageStorage));
});
