import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

/* A blank value (as copied from .env.example) means "not set". */
const given = Object.fromEntries(Object.entries(process.env).filter(([, value]) => value.trim() !== ""));
/* JWT_SECRET is the name older deployments used for the same value. */
given.SESSION_SECRET ??= given.JWT_SECRET;

/* CORS compares origins exactly, so a trailing slash must not survive. */
const origins = z.string().transform((value, ctx) => {
  const list = value
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
  const valid = list.every((item) => /^https?:\/\/[^/\s]+\/?$/i.test(item) && URL.canParse(item));
  if (!list.length || !valid) {
    ctx.addIssue({
      code: "custom",
      message: "FRONTEND_URL must be one or more origins, like https://example.com",
    });
    return z.NEVER;
  }
  return list.map((item) => new URL(item).origin);
});

const envSchema = z
  .object({
    PORT: z.coerce.number().int().positive().default(5000),
    NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
    /* Number of reverse proxies in front of the API. Too high lets clients forge their IP. */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).optional(),
    /* Set by Render itself. */
    RENDER: z
      .string()
      .optional()
      .transform((value) => value === "true"),
    MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
    /* Keys the stored session hashes and the CSRF tokens. */
    SESSION_SECRET: z
      .string({ required_error: "SESSION_SECRET is required" })
      .min(16, "SESSION_SECRET must be at least 16 characters long"),
    /* How long an admin stays signed in, in hours. */
    SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(720).default(168),
    /*
     * Leave unset to choose automatically: "none" (with Secure and Partitioned)
     * when the website and the API are on different sites (e.g. *.vercel.app
     * calling *.onrender.com), otherwise "lax". Set it only to override that.
     */
    COOKIE_SAMESITE: z.enum(["lax", "strict", "none"]).optional(),
    /* The API's own public address; on Render it is read from RENDER_EXTERNAL_URL. */
    PUBLIC_API_URL: z.string().url().optional(),
    RENDER_EXTERNAL_URL: z.string().url().optional(),
    FRONTEND_URL: origins,
    CLOUDINARY_CLOUD_NAME: z.string().min(1, "CLOUDINARY_CLOUD_NAME is required"),
    CLOUDINARY_API_KEY: z.string().min(1, "CLOUDINARY_API_KEY is required"),
    CLOUDINARY_API_SECRET: z.string().min(1, "CLOUDINARY_API_SECRET is required"),
    /* Every upload goes under this Cloudinary folder; only assets inside it are ever deleted. */
    CLOUDINARY_FOLDER: z
      .string()
      .regex(
        /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/,
        "CLOUDINARY_FOLDER may hold letters, numbers, - _ and /"
      )
      .default("personal-site"),
    /* Largest image the admin may upload, in megabytes. */
    MAX_IMAGE_MB: z.coerce.number().positive().max(20).default(10),
    /* A visitor who opens the same post again within this window is not counted twice. */
    VIEW_DEDUP_HOURS: z.coerce.number().positive().max(720).default(6),
    ADMIN_NAME: z.string().default("Abhishek Surana, IAS"),
    ADMIN_EMAIL: z.string().email().optional(),
    ADMIN_PASSWORD: z.string().min(8).optional(),
  })
  .superRefine((value, ctx) => {
    if (value.NODE_ENV !== "production") return;
    const problem = (path, message) => ctx.addIssue({ code: "custom", path: [path], message });
    if (value.SESSION_SECRET.length < 32) {
      problem("SESSION_SECRET", "Use at least 32 random characters in production (openssl rand -hex 48)");
    }
    if (value.TRUST_PROXY === undefined && !value.RENDER) {
      problem("TRUST_PROXY", "Set the number of proxies in front of the API (0 if there is none)");
    }
  });

const parsedEnv = envSchema.safeParse(given);

if (!parsedEnv.success) {
  console.error("Invalid environment variables configuration:");
  console.error(JSON.stringify(parsedEnv.error.format(), null, 2));
  process.exit(1);
}

const { FRONTEND_URL, ...values } = parsedEnv.data;

/*
 * Public suffixes where every subdomain is a separate site (a browser treats
 * a.vercel.app and b.vercel.app as two sites). Elsewhere the last two labels
 * are the site (api.example.com and www.example.com share example.com).
 */
const SHARED_SUFFIXES = [
  "vercel.app",
  "onrender.com",
  "netlify.app",
  "herokuapp.com",
  "github.io",
  "pages.dev",
  "web.app",
  "firebaseapp.com",
  "fly.dev",
  "railway.app",
  "up.railway.app",
  "azurewebsites.net",
  "cloudfront.net",
];
const siteOf = (hostname) => {
  const host = hostname.toLowerCase();
  if (host === "localhost" || /^\d+(?:\.\d+){3}$/.test(host) || host.startsWith("[")) return host;
  const shared = SHARED_SUFFIXES.find((suffix) => host === suffix || host.endsWith(`.${suffix}`));
  const labels = host.split(".");
  return shared ? labels.slice(-(shared.split(".").length + 1)).join(".") : labels.slice(-2).join(".");
};

const apiAddress = values.PUBLIC_API_URL || values.RENDER_EXTERNAL_URL;
const apiSite = apiAddress ? siteOf(new URL(apiAddress).hostname) : null;
/* True when some allowed website origin is on another site than the API, so its requests are cross-site. */
const crossSite =
  Boolean(apiSite) && FRONTEND_URL.some((origin) => siteOf(new URL(origin).hostname) !== apiSite);

/*
 * On a cross-site deployment only SameSite=None works: with Lax or Strict the
 * browser never sends the cookie on the website's API requests, so every
 * sign-in ends at the next request. A leftover COOKIE_SAMESITE=lax is
 * therefore overridden there (and reported), not obeyed.
 */
const sameSite = crossSite ? "none" : (values.COOKIE_SAMESITE ?? "lax");
if (crossSite && values.COOKIE_SAMESITE && values.COOKIE_SAMESITE !== "none") {
  console.warn(
    `[config] COOKIE_SAMESITE=${values.COOKIE_SAMESITE} is ignored: the website (${FRONTEND_URL.join(", ")}) and ` +
      `the API (${apiSite}) are on different sites, where the admin session cookie must be SameSite=None. ` +
      "Remove COOKIE_SAMESITE from the environment."
  );
}

/*
 * Secure everywhere except plain-http local development and tests (Render is
 * always https). "__Host-" makes the browser refuse the cookie unless it is
 * Secure, host-only and Path=/. A cross-site cookie is also Partitioned
 * (CHIPS): browsers that block third-party cookies still keep it, scoped to
 * the website that made the request.
 */
const secureCookie = values.NODE_ENV === "production" || values.RENDER || sameSite === "none";

export const env = {
  ...values,
  FRONTEND_ORIGINS: FRONTEND_URL,
  TRUST_PROXY: values.TRUST_PROXY ?? 0,
  SESSION_COOKIE: {
    name: secureCookie ? "__Host-admin_session" : "admin_session",
    secure: secureCookie,
    sameSite,
    partitioned: sameSite === "none",
    crossSite,
    maxAgeMs: values.SESSION_TTL_HOURS * 60 * 60 * 1000,
  },
};
