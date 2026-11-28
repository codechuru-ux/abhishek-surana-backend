import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { startApp, sessionOf } from "./helpers.js";

let ctx;
before(async () => {
  ctx = await startApp();
});
after(() => ctx.stop());

const change = (body) => ctx.api.admin.patch("/api/admin/account/password", body);
const login = (password) =>
  request(ctx.app).post("/api/admin/login").send({ email: "admin@test.local", password });

/* ---------- Password ---------- */

test("weak, mismatched or unchanged new passwords are refused", async () => {
  const cases = [
    [
      { currentPassword: "correct-password", newPassword: "short1!", confirmPassword: "short1!" },
      "newPassword",
    ],
    [
      { currentPassword: "correct-password", newPassword: "lettersonly!!", confirmPassword: "lettersonly!!" },
      "newPassword",
    ],
    [
      { currentPassword: "correct-password", newPassword: "nosymbol12345", confirmPassword: "nosymbol12345" },
      "newPassword",
    ],
    [
      { currentPassword: "correct-password", newPassword: "Good-pass-123", confirmPassword: "Good-pass-124" },
      "confirmPassword",
    ],
    [{ newPassword: "Good-pass-123", confirmPassword: "Good-pass-123" }, "currentPassword"],
  ];
  for (const [body, field] of cases) {
    const res = await change(body);
    assert.equal(res.status, 422, JSON.stringify(body));
    assert.ok(
      res.body.errors.some((e) => e.field === field),
      JSON.stringify(res.body.errors)
    );
  }
});

test("a wrong current password is refused and nothing changes", async () => {
  const res = await change({
    currentPassword: "not-the-password",
    newPassword: "Good-pass-123",
    confirmPassword: "Good-pass-123",
  });
  assert.equal(res.status, 422);
  assert.equal(res.body.errors[0].field, "currentPassword");
  assert.equal((await login("correct-password")).status, 200);
});

test("changing the password stores a new hash and ends the other sessions", async () => {
  const other = sessionOf(await login("correct-password"));
  const before = await ctx.mongoose.connection.db.collection("admins").findOne({});

  const res = await change({
    currentPassword: "correct-password",
    newPassword: "Good-pass-123",
    confirmPassword: "Good-pass-123",
  });
  assert.equal(res.status, 200);
  assert.ok(res.body.data.otherSessionsEnded >= 1);
  assert.doesNotMatch(res.text, /Good-pass-123|\$2[aby]\$/);

  const after = await ctx.mongoose.connection.db.collection("admins").findOne({});
  assert.notEqual(after.password, before.password);
  assert.match(after.password, /^\$2[aby]\$12\$/);
  assert.ok(after.passwordChangedAt instanceof Date);

  assert.equal((await request(ctx.app).get("/api/admin/me").set("Cookie", other.cookie)).status, 401);
  assert.equal((await ctx.api.admin.get("/api/admin/me")).status, 200, "this session stays signed in");
  assert.equal((await login("correct-password")).status, 401);
  assert.equal((await login("Good-pass-123")).status, 200);
});

test("a disabled account cannot sign in and its sessions stop working", async () => {
  const live = sessionOf(await login("Good-pass-123"));
  await ctx.mongoose.connection.db.collection("admins").updateOne({}, { $set: { status: "disabled" } });
  assert.equal((await request(ctx.app).get("/api/admin/me").set("Cookie", live.cookie)).status, 401);
  const res = await login("Good-pass-123");
  assert.equal(res.status, 401);
  assert.equal(res.body.message, "Invalid email or password.");
  await ctx.mongoose.connection.db.collection("admins").updateOne({}, { $set: { status: "active" } });
});

/* ---------- Theme ---------- */

test("the theme defaults to light before anything is saved", async () => {
  const res = await ctx.api.get("/api/settings");
  assert.equal(res.status, 200);
  assert.equal(res.body.data.theme, "light");
  assert.deepEqual(res.body.data.themes, ["light", "dark"]);
});

test("the admin saves the theme and every visitor gets it", async () => {
  const res = await ctx.api.admin.patch("/api/admin/settings", { theme: "dark" });
  assert.equal(res.status, 200);
  assert.equal(res.body.data.theme, "dark");
  assert.equal((await ctx.api.get("/api/settings")).body.data.theme, "dark");
  const stored = await ctx.mongoose.connection.db.collection("settings").find({}).toArray();
  assert.equal(stored.length, 1);
  assert.equal(stored[0].theme, "dark");
});

test("unknown themes are refused and visitors cannot change the theme", async () => {
  assert.equal((await ctx.api.admin.patch("/api/admin/settings", { theme: "neon" })).status, 422);
  assert.equal((await request(ctx.app).patch("/api/admin/settings").send({ theme: "light" })).status, 401);
  assert.equal((await ctx.api.get("/api/settings")).body.data.theme, "dark");
});

test("public settings expose no account or secret data", async () => {
  const text = (await ctx.api.get("/api/settings")).text;
  assert.doesNotMatch(text, /admin@test\.local|password|secret|session/i);
});
