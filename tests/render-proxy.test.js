import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { startApp } from "./helpers.js";

/* Render's chain: visitor → Cloudflare → private load balancer → app. */
let ctx;
before(async () => {
  process.env.RENDER = "true";
  process.env.TRUST_PROXY = "1"; // a wrong count in the dashboard must not matter
  ctx = await startApp();
});
after(() => ctx.stop());

const fail = (forwarded) =>
  request(ctx.app)
    .post("/api/admin/login")
    .set("X-Forwarded-For", forwarded)
    .send({ email: "x@test.local", password: "wrong-password" });

test("one visitor is one client, whichever proxies carried the request", async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await fail(`203.0.113.7, 172.64.0.${i + 1}, 10.26.0.${i + 1}`);
  assert.equal(last.status, 429);
});

test("visitors behind the same proxies are counted separately", async () => {
  assert.equal((await fail("203.0.113.8, 172.64.0.1, 10.26.0.1")).status, 401);
});

test("forged leading addresses are ignored", async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await fail(`198.51.100.${i}, 203.0.113.9, 162.158.1.1, 10.26.0.1`);
  assert.equal(last.status, 429);
});

test("IPv6 visitors behind IPv6 Cloudflare addresses are counted separately", async () => {
  let last;
  for (let i = 0; i < 12; i++) last = await fail(`2001:db8:1::1, 2400:cb00::${i + 1}, 10.26.0.1`);
  assert.equal(last.status, 429);
  assert.equal((await fail("2001:db8:2::1, 2400:cb00::1, 10.26.0.1")).status, 401);
});
