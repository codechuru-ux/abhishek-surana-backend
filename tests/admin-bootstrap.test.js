import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { MongoMemoryServer } from "mongodb-memory-server";

let mongo;
let mongoose;
let Admin;
let ensureInitialAdmin;

before(async () => {
  mongo = await MongoMemoryServer.create();
  Object.assign(process.env, {
    NODE_ENV: "test",
    MONGODB_URI: mongo.getUri(),
    SESSION_SECRET: "test-secret-value",
    FRONTEND_URL: "http://localhost:5173",
    CLOUDINARY_CLOUD_NAME: "test-cloud",
    CLOUDINARY_API_KEY: "test-key",
    CLOUDINARY_API_SECRET: "test-api-secret",
    ADMIN_EMAIL: "First.Admin@Example.com",
    ADMIN_PASSWORD: "initial-password",
  });
  mongoose = (await import("mongoose")).default;
  await mongoose.connect(mongo.getUri());
  ({ Admin } = await import("../src/models/Admin.js"));
  ({ ensureInitialAdmin } = await import("../src/services/adminBootstrap.js"));
});
after(async () => {
  await mongoose.disconnect();
  await mongo.stop();
});

test("the first admin is created from the environment with a bcrypt hash", async () => {
  await ensureInitialAdmin();
  const admin = await Admin.findOne().select("+password");
  assert.equal(admin.email, "first.admin@example.com");
  assert.match(admin.password, /^\$2[aby]\$12\$/);
  assert.notEqual(admin.password, "initial-password");
  assert.ok(await admin.comparePassword("initial-password"));
});

test("a later start never overwrites a changed password", async () => {
  const admin = await Admin.findOne().select("+password");
  admin.password = "rotated-password";
  await admin.save();
  await ensureInitialAdmin();
  assert.equal(await Admin.countDocuments(), 1);
  const after = await Admin.findOne().select("+password");
  assert.ok(await after.comparePassword("rotated-password"));
});
