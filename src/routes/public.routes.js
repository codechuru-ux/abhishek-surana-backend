import { Router } from "express";
import { PostController } from "../controllers/post.controller.js";
import { DistrictController } from "../controllers/district.controller.js";
import { InitiativeController, PhotoController } from "../controllers/content.controller.js";
import { SettingsController } from "../controllers/account.controller.js";
import { reactionLimiter, viewLimiter } from "../middlewares/rateLimiter.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import {
  publicListPostsSchema,
  postSlugSchema,
  reactionQuerySchema,
  setReactionSchema,
  viewSchema,
  latestPostsSchema,
  batchViewSchema,
} from "../validators/post.validator.js";
import {
  districtContentQuerySchema,
  districtInitiativeSchema,
  districtSlugSchema,
} from "../validators/district.validator.js";
import { galleryQuerySchema } from "../validators/content.validator.js";

/* Mounted at /api. No authentication; responses carry public data only. */
const router = Router();

/* Settings */
router.get("/settings", SettingsController.get);
router.get("/sitemap", SettingsController.sitemap);

/* Postings / districts */
router.get("/districts", DistrictController.publicList);
router.get("/districts/current", DistrictController.current);
router.get("/districts/:slug", validate(districtSlugSchema), DistrictController.page);
router.get("/districts/:slug/photos", validate(districtContentQuerySchema), DistrictController.photos);
router.get(
  "/districts/:slug/initiatives",
  validate(districtContentQuerySchema),
  DistrictController.initiatives
);
router.get(
  "/districts/:slug/initiatives/:initiativeSlug",
  validate(districtInitiativeSchema),
  DistrictController.initiative
);

/* Gallery and Home */
router.get("/photos", validate(galleryQuerySchema), PhotoController.gallery);
router.get("/initiatives/latest", InitiativeController.latest);

/* My Blog: Updates and Articles */
router.get("/posts", validate(publicListPostsSchema), PostController.publicList);
// Fixed paths before /posts/:slug.
router.get("/posts/stats", PostController.stats);
router.get("/posts/latest", validate(latestPostsSchema), PostController.latest);
router.post("/posts/views", viewLimiter, validate(batchViewSchema), PostController.recordViews);
router.get("/posts/:slug", validate(postSlugSchema), PostController.publicGet);
router.get("/posts/:id/reactions", validate(reactionQuerySchema), PostController.getReactions);
router.put("/posts/:id/reaction", reactionLimiter, validate(setReactionSchema), PostController.setReaction);
router.post("/posts/:id/view", viewLimiter, validate(viewSchema), PostController.recordView);

export default router;
