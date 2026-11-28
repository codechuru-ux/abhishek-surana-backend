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
