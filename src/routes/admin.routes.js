import { Router } from "express";
import { PostController } from "../controllers/post.controller.js";
import { DistrictController } from "../controllers/district.controller.js";
import { InitiativeController, PhotoController } from "../controllers/content.controller.js";
import { AccountController, SettingsController } from "../controllers/account.controller.js";
import { protect, requireAdmin } from "../middlewares/auth.middleware.js";
import { imageUpload } from "../middlewares/upload.middleware.js";
import { validate } from "../middlewares/validate.middleware.js";
import {
  adminListPostsSchema,
  createPostSchema,
  postIdSchema,
  updatePostSchema,
} from "../validators/post.validator.js";
import {
  adminDistrictContentQuery,
  adminListDistrictsSchema,
  createDistrictSchema,
  districtIdSchema,
  updateDistrictSchema,
} from "../validators/district.validator.js";
import {
  contentIdSchema,
  createInitiativeSchema,
  createPhotoSchema,
  updateInitiativeSchema,
  updatePhotoSchema,
} from "../validators/content.validator.js";
import { changePasswordSchema, updateSettingsSchema } from "../validators/account.validator.js";

/*
 * Mounted at /api/admin after the login/logout/me routes. Every route needs a
 * signed-in Super Admin; changes also need the CSRF token and an allowed Origin.
 * The session is checked before an upload is read.
 */
const router = Router();
router.use(protect, requireAdmin);

/* My Blog */
router.get("/posts", validate(adminListPostsSchema), PostController.adminList);
router.get("/posts/:id", validate(postIdSchema), PostController.adminGet);
router.post("/posts", imageUpload, validate(createPostSchema), PostController.create);
router.patch("/posts/:id", imageUpload, validate(updatePostSchema), PostController.update);
router.delete("/posts/:id", validate(postIdSchema), PostController.remove);

/* Postings */
router.get("/districts", validate(adminListDistrictsSchema), DistrictController.adminList);
router.get("/districts/:id", validate(districtIdSchema), DistrictController.adminGet);
router.post("/districts", imageUpload, validate(createDistrictSchema), DistrictController.create);
router.patch("/districts/:id", imageUpload, validate(updateDistrictSchema), DistrictController.update);
router.delete("/districts/:id", validate(districtIdSchema), DistrictController.remove);

/* Photos */
router.get("/photos", validate(adminDistrictContentQuery), PhotoController.list);
router.get("/photos/:id", validate(contentIdSchema), PhotoController.get);
router.post("/photos", imageUpload, validate(createPhotoSchema), PhotoController.create);
router.patch("/photos/:id", imageUpload, validate(updatePhotoSchema), PhotoController.update);
router.delete("/photos/:id", validate(contentIdSchema), PhotoController.remove);

/* Initiatives */
router.get("/initiatives", validate(adminDistrictContentQuery), InitiativeController.list);
router.get("/initiatives/:id", validate(contentIdSchema), InitiativeController.get);
router.post("/initiatives", imageUpload, validate(createInitiativeSchema), InitiativeController.create);
router.patch("/initiatives/:id", imageUpload, validate(updateInitiativeSchema), InitiativeController.update);
router.delete("/initiatives/:id", validate(contentIdSchema), InitiativeController.remove);

/* My Account */
router.patch("/account/password", validate(changePasswordSchema), AccountController.changePassword);
router.get("/settings", SettingsController.get);
router.patch("/settings", validate(updateSettingsSchema), SettingsController.update);

export default router;
