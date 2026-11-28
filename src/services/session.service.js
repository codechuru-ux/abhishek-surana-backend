import crypto from "node:crypto";
import { AdminSession } from "../models/AdminSession.js";
import { env } from "../config/env.js";

const keyed = (purpose, value) =>
  crypto.createHmac("sha256", env.SESSION_SECRET).update(`${purpose}:${value}`).digest("base64url");

const sameValue = (a, b) => {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
};

/* Session tokens are 256 random bits, base64url encoded. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export class SessionService {
  static cookieOptions() {
    const { secure, sameSite, partitioned, maxAgeMs } = env.SESSION_COOKIE;
    return { httpOnly: true, secure, sameSite, partitioned, path: "/", maxAge: maxAgeMs };
  }

  /* Reads the session cookie from the raw header; no cookie parser is needed for one value. */
  static readToken(req) {
    const header = req.headers.cookie;
    if (!header) return null;
    const prefix = `${env.SESSION_COOKIE.name}=`;
    for (const part of header.split(";")) {
      const item = part.trim();
      if (item.startsWith(prefix)) {
        const value = item.slice(prefix.length);
        return TOKEN_PATTERN.test(value) ? value : null;
      }
    }
    return null;
  }

  static async create(adminId, userAgent = "") {
    const token = crypto.randomBytes(32).toString("base64url");
    await AdminSession.create({
      tokenHash: keyed("session", token),
      admin: adminId,
      expiresAt: new Date(Date.now() + env.SESSION_COOKIE.maxAgeMs),
      userAgent: String(userAgent).slice(0, 300),
    });
    // Expired sessions are normally removed by the TTL index; this covers databases without it.
    await AdminSession.deleteMany({ expiresAt: { $lte: new Date() } });
    return token;
  }

  static async find(token) {
    if (!token) return null;
    return AdminSession.findOne({
      tokenHash: keyed("session", token),
      expiresAt: { $gt: new Date() },
    }).lean();
  }

  static async destroy(token) {
    if (token) await AdminSession.deleteOne({ tokenHash: keyed("session", token) });
  }

  /* Ends every session of an admin, optionally keeping the one in use. */
  static async destroyAllFor(adminId, keepToken = null) {
    const filter = { admin: adminId };
    if (keepToken) filter.tokenHash = { $ne: keyed("session", keepToken) };
    const { deletedCount } = await AdminSession.deleteMany(filter);
    return deletedCount;
  }

  /*
   * The CSRF token is derived from the session token, so it needs no storage and
   * dies with the session. Only pages on an allowed origin can read it (from the
   * login and /me responses); a forged cross-site request cannot.
   */
  static csrfToken(token) {
    return keyed("csrf", token);
  }

  static validCsrf(token, supplied) {
    return Boolean(token && supplied) && sameValue(this.csrfToken(token), supplied);
  }
}
