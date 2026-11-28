import { Router } from "express";
import { isDbConnected } from "../config/db.js";
import { env } from "../config/env.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { MediaService } from "../services/media.service.js";

const router = Router();

router.get("/health", (req, res) => {
  const dbStatus = isDbConnected() ? "connected" : "disconnected";
  const data = {
    status: isDbConnected() ? "ok" : "degraded",
    timestamp: new Date().toISOString(),
    environment: env.NODE_ENV,
    database: dbStatus,
    // "ok" | "unchecked" | "misconfigured" | "rejected" | "unreachable" (no secrets, no reason text).
    imageStorage: MediaService.connectionStatus().status,
    // How the admin session cookie is sent (no values, nothing secret).
    adminCookie: {
      sameSite: env.SESSION_COOKIE.sameSite,
      secure: env.SESSION_COOKIE.secure,
      partitioned: env.SESSION_COOKIE.partitioned,
      crossSite: env.SESSION_COOKIE.crossSite,
    },
    uptimeSeconds: Math.floor(process.uptime()),
  };

  return ApiResponse.success(res, "API health status check", data);
});

export default router;
