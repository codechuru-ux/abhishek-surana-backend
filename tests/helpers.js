import { MongoMemoryReplSet, MongoMemoryServer } from "mongodb-memory-server";

/*
 * Starts an in-memory MongoDB (a one-node replica set, like Atlas, so
 * transactions run) and loads the app with test settings. Cloudinary is never
 * contacted: uploads and deletions are recorded in `cloud`, and either can be
 * made to fail.
 */
/*
 * realCloudinary: use the real Cloudinary account from .env (only the
 * CLOUDINARY_* values are read from it) inside a separate test folder; nothing
 * is mocked. MongoDB is still the in-memory one, never the real database.
 */
export async function startApp({ replSet = true, realCloudinary = false } = {}) {
  const mongo = replSet
    ? await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } })
    : await MongoMemoryServer.create();
  Object.assign(process.env, {
    NODE_ENV: "test",
    MONGODB_URI: mongo.getUri(),
    SESSION_SECRET: "test-secret-value",
    FRONTEND_URL: "http://localhost:5173",
    ...(realCloudinary
      ? { CLOUDINARY_FOLDER: "personal-site-livetest", MAX_IMAGE_MB: "10" }
      : {
          CLOUDINARY_CLOUD_NAME: "test-cloud",
          CLOUDINARY_API_KEY: "123456789012345",
          CLOUDINARY_API_SECRET: "test-api-secret",
          CLOUDINARY_FOLDER: "personal-site",
          MAX_IMAGE_MB: "1",
        }),
  });
  if (realCloudinary) {
    // Only the Cloudinary values come from .env; everything else stays the test configuration.
    const dotenv = (await import("dotenv")).default;
    const { parsed = {} } = dotenv.config({ processEnv: {} });
    for (const key of ["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]) {
      process.env[key] = parsed[key];
    }
  }

  const mongoose = (await import("mongoose")).default;
  const { cloudinary } = await import("../src/config/cloudinary.js");
  const cloud = {
    uploads: [],
    destroyed: [],
    failUpload: false,
    badResult: null,
    failDestroy: false,
    live: new Set(),
  };
  let counter = 0;
  const { cloudinaryTransport } = await import("../src/services/cloudinaryTransport.js");
  if (!realCloudinary) mockCloudinary(cloudinaryTransport, cloud, () => ++counter);
  return finishStart({ mongo, mongoose, cloudinary, cloud });
}

/* Replaces the one module that talks to Cloudinary; everything above it runs for real. */
function mockCloudinary(transport, cloud, next) {
  transport.upload = async (buffer, { folder }) => {
    await new Promise((resolve) => setImmediate(resolve));
    // true: a generic failure; an object: that Cloudinary error ({ http_code, message, name }).
    if (cloud.failUpload) {
      throw cloud.failUpload === true ? new Error("Cloudinary is unavailable") : cloud.failUpload;
    }
    if (cloud.badResult) return cloud.badResult;
    const publicId = `${folder}/file-${next()}`;
    cloud.uploads.push(publicId);
    cloud.live.add(publicId);
    return {
      public_id: publicId,
      secure_url: `https://res.cloudinary.com/test-cloud/image/upload/v1/${publicId}.png`,
      width: 1200,
      height: 800,
      format: "png",
      bytes: buffer.length,
      created_at: new Date().toISOString(),
    };
  };
  transport.destroy = async (publicId) => {
    if (cloud.failDestroy) throw new Error("Cloudinary timed out");
    cloud.destroyed.push(publicId);
    cloud.live.delete(publicId);
    return { result: "ok" };
  };
}

async function finishStart({ mongo, mongoose, cloudinary, cloud }) {
  await mongoose.connect(mongo.getUri());
  await import("../src/models/index.js");
  const { ensureIndexes } = await import("../src/config/db.js");
  await ensureIndexes();
  const { resetTransactionSupport } = await import("../src/utils/transaction.js");
  resetTransactionSupport();

  const app = (await import("../src/app.js")).default;
  const { Admin } = await import("../src/models/Admin.js");
  await Admin.create({ name: "Test Admin", email: "admin@test.local", password: "correct-password" });

  const request = (await import("supertest")).default;
  const login = await request(app)
    .post("/api/admin/login")
    .send({ email: "admin@test.local", password: "correct-password" });
  const session = sessionOf(login);
  const signed = (req) => req.set("Cookie", session.cookie).set("X-CSRF-Token", session.csrf);

  /* A multipart request: text fields plus an optional image file. */
  const form = (req, fields = {}, file = null) => {
    for (const [key, value] of Object.entries(fields)) req.field(key, String(value));
    if (file) req.attach("image", file.buffer, { filename: file.name, contentType: file.type });
    return req;
  };

  const api = {
    get: (url) => request(app).get(url),
    post: (url, body) => request(app).post(url).send(body),
    put: (url, body) => request(app).put(url).send(body),
    admin: {
      get: (url) => signed(request(app).get(url)),
      post: (url, body) => signed(request(app).post(url)).send(body),
      patch: (url, body) => signed(request(app).patch(url)).send(body),
      delete: (url) => signed(request(app).delete(url)),
      postForm: (url, fields, file) => form(signed(request(app).post(url)), fields, file),
      patchForm: (url, fields, file) => form(signed(request(app).patch(url)), fields, file),
    },
  };

  const stop = async () => {
    await mongoose.disconnect();
    await mongo.stop();
  };

  return { app, api, cloud, cloudinary, mongoose, stop, session, mongoUri: mongo.getUri() };
}

/* The session cookie ("name=value") and CSRF token from a login response. */
export function sessionOf(loginResponse) {
  const header = (loginResponse.headers["set-cookie"] || []).find((c) => /admin_session=/.test(c));
  return { cookie: header?.split(";")[0], csrf: loginResponse.body.data?.csrfToken, setCookie: header };
}

/* Small but real image files (the server checks the first bytes, not the name). */
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
export const png = (name = "photo.png") => ({
  name,
  type: "image/png",
  buffer: Buffer.concat([PNG_SIGNATURE, Buffer.alloc(64, 1)]),
});
export const jpeg = (name = "photo.jpg") => ({
  name,
  type: "image/jpeg",
  buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(64, 2)]),
});
/* Says it is a PNG but is not one. */
export const fakePng = () => ({
  name: "evil.png",
  type: "image/png",
  buffer: Buffer.from("<script>alert(1)</script>"),
});

export const districtFields = (overrides = {}) => ({
  name: "Churu",
  designation: "District Collector & District Magistrate",
  tagline: "समृद्ध चूरू, विकसित चूरू",
  description: "A district in the Shekhawati region of Rajasthan.",
  ...overrides,
});
