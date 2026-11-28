import { Router } from "express";
import healthRoutes from "./health.routes.js";
import authRoutes from "./auth.routes.js";
import adminRoutes from "./admin.routes.js";
import publicRoutes from "./public.routes.js";

const router = Router();

router.use("/", healthRoutes);
router.use("/admin", authRoutes); // login, logout, me (public or self-checking)
router.use("/admin", adminRoutes); // everything else under /admin requires the session
router.use("/", publicRoutes);

export default router;
