import { Router } from "express";
import { AuthController } from "../controllers/auth.controller.js";
import { noStore, protect, requireAdmin, requireTrustedOrigin } from "../middlewares/auth.middleware.js";
import { authLimiter } from "../middlewares/rateLimiter.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import { loginSchema } from "../validators/auth.validator.js";

/* Mounted at /api/admin. */
const router = Router();

router.post(
  "/login",
  noStore,
  requireTrustedOrigin,
  authLimiter,
  validate(loginSchema),
  AuthController.login
);
router.post("/logout", noStore, requireTrustedOrigin, AuthController.logout);
router.get("/me", protect, requireAdmin, AuthController.getMe);

export default router;
