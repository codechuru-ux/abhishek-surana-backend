import { spawnSync } from "node:child_process";

/* npm run test:cloudinary — real uploads to the Cloudinary account in .env (test folder only). */
const result = spawnSync(
  process.execPath,
  ["--test", "--test-concurrency=1", "tests/cloudinary.live.test.js"],
  {
    stdio: "inherit",
    env: { ...process.env, CLOUDINARY_LIVE_TEST: "1" },
  }
);
process.exit(result.status ?? 1);
