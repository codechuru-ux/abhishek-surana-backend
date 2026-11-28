import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MongoMemoryServer } from "mongodb-memory-server";
import mongoose from "mongoose";

/* Child processes run in an empty folder with an explicit environment, so no real .env is ever loaded. */
const src = (file) => fileURLToPath(new URL(`../src/${file}`, import.meta.url));
let mongo;
let cwd;
let client;

before(async () => {
  mongo = await MongoMemoryServer.create();
  cwd = fs.mkdtempSync(path.join(os.tmpdir(), "surana-deploy-test-"));
  client = await mongoose.createConnection(mongo.getUri()).asPromise();
});
after(async () => {
  await client.close();
  await mongo.stop();
  fs.rmSync(cwd, { recursive: true, force: true });
});

/* Asynchronous on purpose: blocking this process would also block the in-memory MongoDB's log pipe. */
const run = (args, overrides = {}) =>
  new Promise((resolve) => {
    const options = {
      cwd,
      timeout: 30000,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        TRUST_PROXY: "1",
        MONGODB_URI: mongo.getUri("test"),
        SESSION_SECRET: "x".repeat(48),
        FRONTEND_URL: "https://site.example",
        CLOUDINARY_CLOUD_NAME: "test",
        CLOUDINARY_API_KEY: "test",
        CLOUDINARY_API_SECRET: "test",
        ...overrides,
      },
    };
    execFile(process.execPath, args, options, (error, stdout, stderr) =>
      resolve({ status: error ? (error.code ?? "killed") : 0, stdout, stderr })
    );
  });

const loadEnv = (overrides) =>
  run(
    [
      "--input-type=module",
      "-e",
      `const { env } = await import(${JSON.stringify(new URL("../src/config/env.js", import.meta.url).href)}); console.log(JSON.stringify({ origins: env.FRONTEND_ORIGINS, cookie: env.SESSION_COOKIE }));`,
    ],
    overrides
  );

test("production refuses a short session secret", async () => {
  assert.equal((await loadEnv({ SESSION_SECRET: "short-secret-value" })).status, 1);
});

test("the old JWT_SECRET name still works for the session secret", async () => {
  assert.equal((await loadEnv({ SESSION_SECRET: "", JWT_SECRET: "y".repeat(48) })).status, 0);
});

test("production session cookies are Secure and host-only", async () => {
  const { cookie } = JSON.parse((await loadEnv()).stdout);
  assert.equal(cookie.name, "__Host-admin_session");
  assert.equal(cookie.secure, true);
  assert.equal(cookie.sameSite, "lax");
  const crossSite = JSON.parse((await loadEnv({ COOKIE_SAMESITE: "none" })).stdout).cookie;
  assert.equal(crossSite.sameSite, "none");
  assert.equal(crossSite.secure, true);
});

test("production requires an explicit proxy setting", async () => {
  assert.equal((await loadEnv({ TRUST_PROXY: "" })).status, 1);
});

test("frontend origins are normalised and each one is checked", async () => {
  const good = await loadEnv({ FRONTEND_URL: "https://a.example/, https://b.example" });
  assert.deepEqual(JSON.parse(good.stdout).origins, ["https://a.example", "https://b.example"]);
  assert.equal((await loadEnv({ FRONTEND_URL: "https://a.example,not-a-url" })).status, 1);
});

test("blank optional variables, as in .env.example, are accepted", async () => {
  assert.equal((await loadEnv({ PORT: "", SITE_URL: "", ADMIN_EMAIL: "", ADMIN_PASSWORD: "" })).status, 0);
});

/* Starts the real server (node src/server.js) and resolves once it is listening. */
const startServer = (port, overrides = {}) =>
  new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [src("server.js")], {
      cwd,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        TRUST_PROXY: "1",
        PORT: String(port),
        MONGODB_URI: mongo.getUri("restart"),
        SESSION_SECRET: "x".repeat(48),
        FRONTEND_URL: "https://site.example",
        CLOUDINARY_CLOUD_NAME: "test",
        CLOUDINARY_API_KEY: "test",
        CLOUDINARY_API_SECRET: "test",
        ADMIN_EMAIL: "first@example.com",
        ADMIN_PASSWORD: "First-pass-123",
        ...overrides,
      },
    });
    let output = "";
    const timer = setTimeout(() => reject(new Error(`server did not start: ${output}`)), 30000);
    const onData = (chunk) => {
      output += chunk;
      if (output.includes("API listening")) {
        clearTimeout(timer);
        resolve(child);
      }
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("exit", (code) => reject(new Error(`server exited (${code}): ${output}`)));
  });

const stopServer = (child) =>
  new Promise((resolve) => {
    child.removeAllListeners("exit");
    child.on("exit", resolve);
    child.kill();
  });

test("the real server creates its indexes and keeps data across a restart", async () => {
  const port = 5600 + Math.floor(Math.random() * 300);
  const base = `http://127.0.0.1:${port}/api`;
  let server = await startServer(port);
  try {
    const login = await fetch(`${base}/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "first@example.com", password: "First-pass-123" }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie").split(";")[0];
    assert.match(cookie, /^__Host-admin_session=/);
    const { csrfToken } = (await login.json()).data;
    const created = await fetch(`${base}/admin/posts`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie, "X-CSRF-Token": csrfToken },
      body: JSON.stringify({ type: "article", title: "Survives restarts", description: "Stored in MongoDB" }),
    });
    assert.equal(created.status, 201);
    const theme = await fetch(`${base}/admin/settings`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie, "X-CSRF-Token": csrfToken },
      body: JSON.stringify({ theme: "dark" }),
    });
    assert.equal(theme.status, 200);
  } finally {
    await stopServer(server);
  }

  const db = client.getClient().db("restart");
  const districtIndexes = await db.collection("districts").indexes();
  assert.ok(districtIndexes.some((index) => index.name === "one_current_posting" && index.unique));
  assert.ok((await db.collection("posts").indexes()).some((index) => index.unique && index.key.slug));
  assert.equal(await db.collection("admins").countDocuments(), 1);

  server = await startServer(port, { ADMIN_PASSWORD: "changed-in-env-1!" });
  try {
    const posts = await (await fetch(`${base}/posts?type=article`)).json();
    assert.deepEqual(
      posts.data.map((post) => post.title),
      ["Survives restarts"]
    );
    assert.equal((await (await fetch(`${base}/settings`)).json()).data.theme, "dark");
    // The admin is not recreated or overwritten by the environment on a later start.
    const again = await fetch(`${base}/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: "first@example.com", password: "First-pass-123" }),
    });
    assert.equal(again.status, 200);
    assert.equal(await db.collection("admins").countDocuments(), 1);
  } finally {
    await stopServer(server);
  }
});

test("a Cloudinary display name instead of the cloud name is detected without printing secrets", async () => {
  const check = (overrides) =>
    run(
      [
        "--input-type=module",
        "-e",
        `const { cloudinaryConfigProblem } = await import(${JSON.stringify(new URL("../src/config/cloudinary.js", import.meta.url).href)}); console.log(JSON.stringify(cloudinaryConfigProblem));`,
      ],
      { CLOUDINARY_API_KEY: "123456789012345", CLOUDINARY_API_SECRET: "very-secret-value-123", ...overrides }
    );
  const bad = await check({ CLOUDINARY_CLOUD_NAME: "Abhishek Surana" });
  assert.match(JSON.parse(bad.stdout), /CLOUDINARY_CLOUD_NAME is not a valid Cloudinary cloud name/);
  assert.doesNotMatch(bad.stdout, /very-secret-value/);
  const good = await check({ CLOUDINARY_CLOUD_NAME: "dx7abc123" });
  assert.equal(JSON.parse(good.stdout), null);
});

/* The production layout: website on Vercel, API on Render, so every admin request is cross-site. */
const RENDER_SPLIT = {
  RENDER: "true",
  RENDER_EXTERNAL_URL: "https://abhishek-surana-backend-rg6l.onrender.com",
  FRONTEND_URL: "https://abhishek-surana.vercel.app",
  NODE_ENV: "development",
};

test("Vercel website + Render API: the session cookie is SameSite=None, Secure and Partitioned", async () => {
  const res = await loadEnv(RENDER_SPLIT);
  assert.equal(res.status, 0, res.stderr);
  const { cookie } = JSON.parse(res.stdout);
  assert.equal(cookie.crossSite, true);
  assert.equal(cookie.sameSite, "none");
  assert.equal(cookie.secure, true);
  assert.equal(cookie.partitioned, true);
  assert.equal(cookie.name, "__Host-admin_session");
});

test("a leftover COOKIE_SAMESITE=lax on the Render layout is overridden to None and reported", async () => {
  const res = await loadEnv({ ...RENDER_SPLIT, COOKIE_SAMESITE: "lax" });
  const { cookie } = JSON.parse(res.stdout);
  assert.equal(cookie.sameSite, "none");
  assert.equal(cookie.partitioned, true);
  assert.match(res.stderr, /COOKIE_SAMESITE=lax is ignored/);
});

test("website and API under one domain keep SameSite=Lax", async () => {
  const { cookie } = JSON.parse(
    (
      await loadEnv({
        PUBLIC_API_URL: "https://api.abhisheksurana.in",
        FRONTEND_URL: "https://www.abhisheksurana.in",
      })
    ).stdout
  );
  assert.equal(cookie.crossSite, false);
  assert.equal(cookie.sameSite, "lax");
  assert.equal(cookie.partitioned, false);
});

test("two subdomains of a shared host (vercel.app) are different sites", async () => {
  const { cookie } = JSON.parse(
    (await loadEnv({ PUBLIC_API_URL: "https://api-x.vercel.app", FRONTEND_URL: "https://site-x.vercel.app" }))
      .stdout
  );
  assert.equal(cookie.crossSite, true);
  assert.equal(cookie.sameSite, "none");
});

test("on the Render layout a browser-style sign-in stays signed in, and logout ends it", async () => {
  const port = 5900 + Math.floor(Math.random() * 90);
  const base = `http://127.0.0.1:${port}/api`;
  const origin = RENDER_SPLIT.FRONTEND_URL;
  // COOKIE_SAMESITE=lax as it is set on Render today.
  const server = await startServer(port, {
    ...RENDER_SPLIT,
    COOKIE_SAMESITE: "lax",
    MONGODB_URI: mongo.getUri("render-split"),
  });
  try {
    const login = await fetch(`${base}/admin/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: origin },
      body: JSON.stringify({ email: "first@example.com", password: "First-pass-123" }),
    });
    assert.equal(login.status, 200);
    assert.equal(login.headers.get("access-control-allow-origin"), origin);
    assert.equal(login.headers.get("access-control-allow-credentials"), "true");
    const setCookie = login.headers.get("set-cookie");
    assert.match(setCookie, /^__Host-admin_session=[A-Za-z0-9_-]{43};/);
    for (const flag of [/; HttpOnly/i, /; Secure/i, /; SameSite=None/i, /; Partitioned/i, /; Path=\//i]) {
      assert.match(setCookie, flag);
    }
    assert.doesNotMatch(setCookie, /Domain=/i);
    const cookie = setCookie.split(";")[0];
    const { csrfToken } = (await login.json()).data;

    // What the dashboard does next, and again after a refresh.
    for (let i = 0; i < 2; i++) {
      const me = await fetch(`${base}/admin/me`, { headers: { Cookie: cookie, Origin: origin } });
      assert.equal(me.status, 200);
    }
    const write = await fetch(`${base}/admin/settings`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
        Origin: origin,
        "X-CSRF-Token": csrfToken,
      },
      body: JSON.stringify({ theme: "light" }),
    });
    assert.equal(write.status, 200);
    const health = await (await fetch(`${base}/health`)).json();
    assert.deepEqual(health.data.adminCookie, {
      sameSite: "none",
      secure: true,
      partitioned: true,
      crossSite: true,
    });

    const logout = await fetch(`${base}/admin/logout`, {
      method: "POST",
      headers: { Cookie: cookie, Origin: origin, "X-CSRF-Token": csrfToken },
    });
    assert.equal(logout.status, 200);
    assert.match(logout.headers.get("set-cookie"), /__Host-admin_session=;.*Partitioned/i);
    assert.equal((await fetch(`${base}/admin/me`, { headers: { Cookie: cookie } })).status, 401);
    assert.equal(
      (await fetch(`${base}/admin/me`, { headers: { Cookie: "__Host-admin_session=" + "x".repeat(43) } }))
        .status,
      401
    );
  } finally {
    await stopServer(server);
  }
});
