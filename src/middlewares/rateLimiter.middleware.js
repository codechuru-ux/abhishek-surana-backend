import rateLimit from "express-rate-limit";
import { ApiError } from "../utils/ApiError.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { env } from "../config/env.js";

const createLimiter = (windowMinutes, maxRequests, message, { skipInTest = false, ...options } = {}) => {
  return rateLimit({
    // Hosting health checks must never be rate limited.
    skip: (req) => (skipInTest && env.NODE_ENV === "test") || req.path === "/api/health",
    windowMs: windowMinutes * 60 * 1000,
    max: maxRequests,
    standardHeaders: true,
    legacyHeaders: false,
    ...options,
    handler: (req, res, next) => {
      next(new ApiError(HTTP_STATUS.TOO_MANY_REQUESTS, message));
    },
  });
};

export const globalLimiter = createLimiter(
  15,
  1500, // mobile networks put many visitors behind one IP
  "Too many requests from this IP, please try again in 15 minutes.",
  { skipInTest: true }
);
export const authLimiter = createLimiter(
  15,
  10,
  "Too many login attempts. Account temporarily throttled. Please try again after 15 minutes.",
  { skipSuccessfulRequests: true }
);
/* Public interactions: generous for real readers, a ceiling for scripts. */
export const reactionLimiter = createLimiter(5, 60, "Too many reactions. Please wait a moment.");
export const viewLimiter = createLimiter(5, 200, "Too many requests. Please wait a moment.");
