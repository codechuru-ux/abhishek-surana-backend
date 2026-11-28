import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import zlib from "node:zlib";
import { startApp, districtFields } from "./helpers.js";

/*
 * Real uploads to the Cloudinary account in .env (folder "personal-site-livetest",
 * removed again at the end), with an in-memory MongoDB. Off by default:
 *
 *   npm run test:cloudinary
 *
 * Every image is uploaded through the API, read back through the public API,
 * downloaded from its Cloudinary URL, then replaced and deleted, and each step
 * is checked against Cloudinary itself.
 */
const LIVE = process.env.CLOUDINARY_LIVE_TEST === "1";

/* A real, decodable PNG (Cloudinary rejects fake bytes). */
const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
const chunk = (type, data) => {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
};
const realPng = (width, height, [r, g, b]) => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(width * 3).map((_, i) => [r, g, b][i % 3])]);
  const pixels = zlib.deflateSync(Buffer.concat(Array.from({ length: height }, () => row)));
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", pixels),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};
let colour = 0;
const image = (name) => ({
  name: `${name}.png`,
  type: "image/png",
  buffer: realPng(64, 48, [(colour += 40) % 256, 120, 200]),
});

let ctx;
before(async () => {
  if (!LIVE) return;
  ctx = await startApp({ realCloudinary: true });
});
after(async () => {
  if (!ctx) return;
  // Safety net: nothing from this run stays in the account.
  await ctx.cloudinary.api.delete_resources_by_prefix("personal-site-livetest/").catch(() => {});
  await ctx.stop();
});

const existsInCloudinary = async (publicId) => {
  try {
    await ctx.cloudinary.api.resource(publicId);
    return true;
  } catch (error) {
    if ((error.error?.http_code ?? error.http_code) === 404) return false;
    throw error;
  }
};

const download = async (url) => {
  const res = await fetch(url);
  return {
    status: res.status,
    type: res.headers.get("content-type"),
    size: (await res.arrayBuffer()).byteLength,
  };
};

/* Checks an uploaded image end to end and returns it. */
const verifyUploaded = async (img) => {
  assert.match(img.url, /^https:\/\/res\.cloudinary\.com\//);
  assert.match(img.publicId, /^personal-site-livetest\//);
  assert.equal(img.width, 64);
  assert.equal(img.height, 48);
  assert.ok(await existsInCloudinary(img.publicId), "the asset exists in Cloudinary");
  const file = await download(img.url);
  assert.equal(file.status, 200, "the URL opens");
  assert.match(file.type, /^image\//);
  assert.ok(file.size > 0);
  return img;
};

test(
  "Cloudinary accepts the credentials in .env",
  { skip: !LIVE && "set CLOUDINARY_LIVE_TEST=1" },
  async () => {
    const { MediaService } = await import("../src/services/media.service.js");
    const status = await MediaService.checkConnection();
    assert.equal(status.status, "ok", `Cloudinary: ${status.status} ${status.reason ?? ""}`);
  }
);

test(
  "real upload, public read, download, replace and delete for all five image types",
  { skip: !LIVE },
  async () => {
    const district = (
      await ctx.api.admin.postForm(
        "/api/admin/districts",
        districtFields({ isCurrent: "true" }),
        image("hero")
      )
    ).body.data;
    const cases = [
      {
        label: "Blog Update",
        create: () =>
          ctx.api.admin.postForm(
            "/api/admin/posts",
            { type: "update", title: "Live update", description: "d" },
            image("update")
          ),
        pick: (d) => d.image,
        publicRead: async (d) => (await ctx.api.get(`/api/posts/${d.slug}`)).body.data.image,
        replace: (d) => ctx.api.admin.patchForm(`/api/admin/posts/${d.id}`, {}, image("update-2")),
        remove: (d) => ctx.api.admin.delete(`/api/admin/posts/${d.id}`),
      },
      {
        label: "Blog Article",
        create: () =>
          ctx.api.admin.postForm(
            "/api/admin/posts",
            { type: "article", title: "Live article", description: "d" },
            image("article")
          ),
        pick: (d) => d.image,
        publicRead: async () => (await ctx.api.get("/api/posts/latest")).body.data.article.image,
        replace: (d) => ctx.api.admin.patchForm(`/api/admin/posts/${d.id}`, {}, image("article-2")),
        remove: (d) => ctx.api.admin.delete(`/api/admin/posts/${d.id}`),
      },
      {
        label: "District hero",
        create: async () => ({ status: 201, body: { data: district } }),
        pick: (d) => d.heroImage,
        publicRead: async (d) => (await ctx.api.get(`/api/districts/${d.slug}`)).body.data.heroImage,
        replace: (d) => ctx.api.admin.patchForm(`/api/admin/districts/${d.id}`, {}, image("hero-2")),
        remove: null, // deleted last, with everything in it
      },
      {
        label: "District photo",
        create: () =>
          ctx.api.admin.postForm(
            "/api/admin/photos",
            { district: district.id, title: "Live photo", description: "d" },
            image("photo")
          ),
        pick: (d) => d.image,
        publicRead: async (d) =>
          (await ctx.api.get(`/api/districts/${district.slug}/photos`)).body.data.find((p) => p.id === d.id)
            .image,
        replace: (d) => ctx.api.admin.patchForm(`/api/admin/photos/${d.id}`, {}, image("photo-2")),
        remove: (d) => ctx.api.admin.delete(`/api/admin/photos/${d.id}`),
      },
      {
        label: "Initiative",
        create: () =>
          ctx.api.admin.postForm(
            "/api/admin/initiatives",
            { district: district.id, title: "Live initiative", tagline: "t", description: "d" },
            image("initiative")
          ),
        pick: (d) => d.image,
        publicRead: async () => (await ctx.api.get("/api/initiatives/latest")).body.data[0].image,
        replace: (d) => ctx.api.admin.patchForm(`/api/admin/initiatives/${d.id}`, {}, image("initiative-2")),
        remove: (d) => ctx.api.admin.delete(`/api/admin/initiatives/${d.id}`),
      },
    ];

    for (const c of cases) {
      const created = await c.create();
      assert.equal(created.status, 201, `${c.label}: ${JSON.stringify(created.body)}`);
      const img = await verifyUploaded(c.pick(created.body.data));

      // The public API returns the same stored image.
      assert.deepEqual(await c.publicRead(created.body.data), img, `${c.label}: public API`);

      // Replace: the new asset exists, the old one is gone from Cloudinary.
      const replaced = await c.replace(created.body.data);
      assert.equal(replaced.status, 200, `${c.label} replace: ${JSON.stringify(replaced.body)}`);
      const next = await verifyUploaded(c.pick(replaced.body.data));
      assert.notEqual(next.publicId, img.publicId);
      assert.equal(await existsInCloudinary(img.publicId), false, `${c.label}: old asset deleted`);

      if (c.remove) {
        const removed = await c.remove(replaced.body.data);
        assert.equal(removed.status, 200);
        assert.deepEqual(removed.body.data.media, { deleted: 1, queued: 0, kept: 0 });
        assert.equal(await existsInCloudinary(next.publicId), false, `${c.label}: deleted from Cloudinary`);
      }
    }

    // A district delete removes its own remaining images from Cloudinary.
    const hero = (await ctx.api.get(`/api/districts/${district.slug}`)).body.data.heroImage;
    const removed = await ctx.api.admin.delete(`/api/admin/districts/${district.id}`);
    assert.equal(removed.status, 200);
    assert.equal(await existsInCloudinary(hero.publicId), false);
  }
);

test("an image stays reachable after the application restarts", { skip: !LIVE }, async () => {
  const created = await ctx.api.admin.postForm(
    "/api/admin/posts",
    { type: "update", title: "Survives restart", description: "d" },
    image("restart")
  );
  assert.equal(created.status, 201);
  await ctx.mongoose.disconnect();
  await ctx.mongoose.connect(ctx.mongoUri);
  const after = (await ctx.api.get(`/api/posts/${created.body.data.slug}`)).body.data.image;
  assert.deepEqual(after, created.body.data.image);
  assert.equal((await download(after.url)).status, 200);
  await ctx.api.admin.delete(`/api/admin/posts/${created.body.data.id}`);
});

test("Cloudinary itself refuses a corrupt image and nothing is saved", { skip: !LIVE }, async () => {
  const broken = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(200, 3),
  ]);
  const res = await ctx.api.admin.postForm(
    "/api/admin/posts",
    { type: "update", title: "Corrupt", description: "d" },
    { name: "broken.png", type: "image/png", buffer: broken }
  );
  assert.equal(res.status, 422);
  assert.equal(res.body.code, "UPLOAD_REJECTED");
  assert.equal((await ctx.api.get("/api/posts/stats")).body.data.updates, 0);
});
