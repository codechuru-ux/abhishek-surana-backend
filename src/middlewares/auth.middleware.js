import { env } from "../config/env.js";
import { SessionService } from "../services/session.service.js";
import { ApiError } from "../utils/ApiError.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { Admin, isActiveSuperAdmin } from "../models/Admin.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export const isSafeMethod = (req) => SAFE_METHODS.has(req.method);

/*
 * Browsers always send Origin on cross-site requests that change state. A
 * request from another site is refused even before its CSRF token is checked.
 */
export const requireTrustedOrigin = (req, res, next) => {
  const origin = req.get("origin");
  if (origin && !env.FRONTEND_ORIGINS.includes(origin)) {
    return next(new ApiError(HTTP_STATUS.FORBIDDEN, "Request blocked: untrusted origin."));
  }
  next();
};

/* Admin data must never be kept by the browser or a shared cache. */
export const noStore = (req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
};

export const checkCsrf = (req, token) => {
  if (!SessionService.validCsrf(token, req.get("x-csrf-token"))) {
    throw new ApiError(
      HTTP_STATUS.FORBIDDEN,
      "Your security token is missing or out of date. Reload the page."
    );
  }
};

/*
 * Signed-in admin from the HttpOnly session cookie. Requests that change state
 * must also come from an allowed origin and carry the session's CSRF token.
 */
export const protect = asyncHandler(async (req, res, next) => {
  res.set("Cache-Control", "no-store");

  const token = SessionService.readToken(req);
  const session = await SessionService.find(token);
  if (!session) {
    throw new ApiError(HTTP_STATUS.UNAUTHORIZED, "Authentication required.");
  }

  if (!isSafeMethod(req)) {
    const origin = req.get("origin");
    if (origin && !env.FRONTEND_ORIGINS.includes(origin)) {
      throw new ApiError(HTTP_STATUS.FORBIDDEN, "Request blocked: untrusted origin.");
    }
    checkCsrf(req, token);
  }

  const account = await Admin.findById(session.admin).lean();
  if (!isActiveSuperAdmin(account)) {
    await SessionService.destroy(token);
    throw new ApiError(HTTP_STATUS.UNAUTHORIZED, "Please sign in again.");
  }

  req.admin = account;
  req.sessionToken = token;
  next();
});

export const requireAdmin = (req, res, next) => {
  if (!req.admin) {
    return next(new ApiError(HTTP_STATUS.UNAUTHORIZED, "Authentication required."));
  }

  if (!isActiveSuperAdmin(req.admin)) {
    return next(new ApiError(HTTP_STATUS.FORBIDDEN, "Administrative privileges required."));
  }

  next();
};
