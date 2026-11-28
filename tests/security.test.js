import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { startApp, sessionOf } from "./helpers.js";

let ctx;
before(async () => {
  process.env.TRUST_PROXY = "1";
  ctx = await startApp();
});
after(() => ctx.stop());

let nextIp = 1;
const freshIp = () => `192.0.2.${nextIp++}`;

const login = (ip = freshIp(), password = "correct-password", email = "admin@test.local") =>
  request(ctx.app).post("/api/admin/login").set("X-Forwarded-For", ip).send({ email, password });

const me = (cookie) =>
  request(ctx.app)
    .get("/api/admin/me")
    .set("Cookie", cookie ?? "");

const signedIn = async () => sessionOf(await login());

/* ---------- Login ---------- */

test("correct credentials sign in with an HttpOnly session cookie", async () => {
  const res = await login();
  assert.equal(res.status, 200);
  const { setCookie, csrf } = sessionOf(res);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);
  assert.match(setCookie, /Path=\//);
  assert.ok(csrf, "a CSRF token is returned");
  assert.equal(res.body.data.admin.email, "admin@test.local");
  assert.equal(res.headers["cache-control"], "no-store");
});

test("email is matched without regard to case or surrounding spaces", async () => {
  assert.equal((await login(freshIp(), "correct-password", "  Admin@Test.LOCAL ")).status, 200);
});

test("wrong password and unknown email fail with the same message", async () => {
  const wrongPassword = await login(freshIp(), "wrong-password");
  const unknownEmail = await login(freshIp(), "correct-password", "nobody@test.local");
  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  assert.equal(wrongPassword.body.message, unknownEmail.body.message);
  assert.equal(wrongPassword.headers["set-cookie"], undefined);
  assert.equal(unknownEmail.headers["set-cookie"], undefined);
});

test("empty and malformed input is rejected with field errors", async () => {
  const cases = [
    [{}, ["email", "password"]],
    [{ email: "", password: "" }, ["email", "password"]],
    [{ email: "not-an-email", password: "x" }, ["email"]],
    [{ email: { $ne: null }, password: { $ne: null } }, ["email", "password"]],
    [{ email: "admin@test.local", password: "x".repeat(129) }, ["password"]],
  ];
  for (const [body, fields] of cases) {
    const res = await request(ctx.app).post("/api/admin/login").set("X-Forwarded-For", freshIp()).send(body);
    assert.equal(res.status, 422, JSON.stringify(body));
    assert.deepEqual([...new Set(res.body.errors.map((e) => e.field))].sort(), fields, JSON.stringify(body));
  }
});

test("form-encoded bodies are not parsed", async () => {
  const res = await request(ctx.app)
    .post("/api/admin/login")
    .set("X-Forwarded-For", freshIp())
    .type("form")
    .send("email=admin@test.local&password=correct-password");
  assert.equal(res.status, 422);
});

test("login from another site's page is refused", async () => {
  const res = await login().set("Origin", "https://evil.example");
  assert.equal(res.status, 403);
  assert.equal(res.headers["set-cookie"], undefined);
});

test("responses never contain the password or its hash", async () => {
  const res = await login();
  const { cookie } = sessionOf(res);
  for (const body of [
    res.text,
    (await me(cookie)).text,
    (await ctx.api.admin.get("/api/admin/settings")).text,
  ]) {
    assert.doesNotMatch(body, /correct-password|\$2[aby]\$|"password"/);
  }
});

/* ---------- Session ---------- */

test("the session cookie authenticates /me, as after a page refresh", async () => {
  const { cookie, csrf } = await signedIn();
  for (let i = 0; i < 3; i++) {
    const res = await me(cookie);
    assert.equal(res.status, 200);
    assert.equal(res.body.data.admin.email, "admin@test.local");
    assert.equal(res.body.data.csrfToken, csrf);
  }
});

test("no cookie, an unknown cookie, or a bearer token is not signed in", async () => {
  assert.equal((await me()).status, 401);
  assert.equal((await me(`admin_session=${"a".repeat(43)}`)).status, 401);
  assert.equal((await me("admin_session=garbage")).status, 401);
  const res = await request(ctx.app).get("/api/admin/me").set("Authorization", "Bearer anything");
  assert.equal(res.status, 401);
});

test("the stored session is a hash, not the cookie value", async () => {
  const { cookie } = await signedIn();
  const value = cookie.split("=")[1];
  const stored = await ctx.mongoose.connection.db.collection("adminsessions").find().toArray();
  assert.ok(stored.length > 0);
  assert.ok(stored.every((s) => s.tokenHash !== value));
});

test("an expired session is refused", async () => {
  const { cookie } = await signedIn();
  const sessions = ctx.mongoose.connection.db.collection("adminsessions");
  const [newest] = await sessions.find().sort({ createdAt: -1 }).limit(1).toArray();
  await sessions.updateOne({ _id: newest._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  assert.equal((await me(cookie)).status, 401);
});

test("logout ends the session on the server", async () => {
  const { cookie, csrf } = await signedIn();
  const res = await request(ctx.app)
    .post("/api/admin/logout")
    .set("Cookie", cookie)
    .set("X-CSRF-Token", csrf);
  assert.equal(res.status, 200);
  assert.match(res.headers["set-cookie"][0], /admin_session=;/);
  // The old cookie value is useless even if a copy was kept.
  assert.equal((await me(cookie)).status, 401);
  assert.equal((await request(ctx.app).get("/api/admin/posts").set("Cookie", cookie)).status, 401);
});

test("logout without the CSRF token does not end the session", async () => {
  const { cookie } = await signedIn();
  const res = await request(ctx.app).post("/api/admin/logout").set("Cookie", cookie);
  assert.equal(res.status, 403);
  assert.equal((await me(cookie)).status, 200);
});

test("signing in again replaces the session sent with the request", async () => {
  const first = await signedIn();
  const second = sessionOf(await login().set("Cookie", first.cookie));
  assert.equal((await me(first.cookie)).status, 401);
  assert.equal((await me(second.cookie)).status, 200);
});

/* ---------- CSRF ---------- */

test("a cookie alone cannot change data (forged cross-site request)", async () => {
  const { cookie } = await signedIn();
  for (const type of ["json", "form"]) {
    const res = await request(ctx.app)
      .post("/api/admin/posts")
      .set("Cookie", cookie)
      .set("Origin", "https://evil.example")
      .type(type)
      .send({ type: "update", title: "forged", description: "forged" });
    assert.equal(res.status, 403);
  }
  const noToken = await request(ctx.app)
    .post("/api/admin/posts")
    .set("Cookie", cookie)
    .send({ type: "update", title: "forged", description: "forged" });
  assert.equal(noToken.status, 403);
  const wrongToken = await request(ctx.app)
    .post("/api/admin/posts")
    .set("Cookie", cookie)
    .set("X-CSRF-Token", "wrong")
    .send({ type: "update", title: "forged", description: "forged" });
  assert.equal(wrongToken.status, 403);
  assert.equal(await ctx.mongoose.connection.db.collection("posts").countDocuments(), 0);
});

test("another session's CSRF token is not accepted", async () => {
  const a = await signedIn();
  const b = await signedIn();
  const res = await request(ctx.app)
    .patch("/api/admin/settings")
    .set("Cookie", a.cookie)
    .set("X-CSRF-Token", b.csrf)
    .send({ theme: "dark" });
  assert.equal(res.status, 403);
});

test("CORS allows credentials only for the configured frontend", async () => {
  const allowed = await request(ctx.app)
    .options("/api/admin/login")
    .set("Origin", "http://localhost:5173")
    .set("Access-Control-Request-Method", "POST")
    .set("Access-Control-Request-Headers", "content-type,x-csrf-token");
  assert.equal(allowed.headers["access-control-allow-origin"], "http://localhost:5173");
  assert.equal(allowed.headers["access-control-allow-credentials"], "true");
  assert.match(allowed.headers["access-control-allow-headers"], /X-CSRF-Token/i);

  const other = await request(ctx.app).options("/api/admin/login").set("Origin", "https://evil.example");
  assert.equal(other.headers["access-control-allow-origin"], undefined);
});

/* ---------- Rate limiting ---------- */

test("one client's failed logins do not lock out another client", async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await login("198.51.100.1", "wrong-password");
  assert.equal(last.status, 429);
  assert.equal((await login("203.0.113.9")).status, 200);
});

test("a forged forwarded address does not bypass the limiter", async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await login(`10.0.0.${i}, 198.51.100.2`, "wrong-password");
  assert.equal(last.status, 429);
});

test("successful logins do not use up the failure limit", async () => {
  for (let i = 0; i < 12; i++) assert.equal((await login("198.51.100.3")).status, 200);
});

/* ---------- Other ---------- */

test("query operators are not accepted from the URL", async () => {
  // An operator in a key is just an unknown parameter; a repeated key is refused, never run as a query.
  assert.equal((await ctx.api.admin.get("/api/admin/posts?search[$regex]=a")).status, 200);
  assert.equal((await ctx.api.admin.get("/api/admin/posts?search=a&search=b")).status, 422);
  assert.equal((await ctx.api.admin.get("/api/admin/posts?type[$ne]=update")).status, 200);
});

test("malformed addresses are a client error", async () => {
  assert.equal((await ctx.api.get("/api/posts/%ZZ")).status, 400);
});

test("health follows the real connection state", async () => {
  assert.equal((await ctx.api.get("/api/health")).body.data.database, "connected");
});

test("changing the password signs out other sessions and keeps this one", async () => {
  const other = await signedIn();
  const current = await signedIn();
  const res = await request(ctx.app)
    .patch("/api/admin/account/password")
    .set("Cookie", current.cookie)
    .set("X-CSRF-Token", current.csrf)
    .send({
      currentPassword: "correct-password",
      newPassword: "another-password-1!",
      confirmPassword: "another-password-1!",
    });
  assert.equal(res.status, 200);
  assert.equal((await me(other.cookie)).status, 401);
  assert.equal((await me(current.cookie)).status, 200);
  assert.equal((await login(freshIp(), "correct-password")).status, 401);
  assert.equal((await login(freshIp(), "another-password-1!")).status, 200);
});
