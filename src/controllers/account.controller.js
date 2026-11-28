import { AccountService } from "../services/account.service.js";
import { SettingsService } from "../services/settings.service.js";
import { Post } from "../models/Post.js";
import { District } from "../models/District.js";
import { Initiative } from "../models/Initiative.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

export class AccountController {
  static changePassword = asyncHandler(async (req, res) =>
    ApiResponse.success(
      res,
      "Password changed. Other browsers have been signed out.",
      await AccountService.changePassword(req.admin._id, req.sessionToken, req.body)
    )
  );
}

export class SettingsController {
  static get = asyncHandler(async (req, res) =>
    ApiResponse.success(res, "Settings fetched", await SettingsService.get())
  );

  static update = asyncHandler(async (req, res) =>
    ApiResponse.success(res, "Theme saved", await SettingsService.update(req.body))
  );

  /* Public addresses for the frontend's build-time sitemap. */
  static sitemap = asyncHandler(async (req, res) => {
    const [districts, posts, initiatives] = await Promise.all([
      District.find({}).select("slug updatedAt").lean(),
      Post.find({}).select("slug type updatedAt").lean(),
      Initiative.find({}).select("slug districtSlug updatedAt").lean(),
    ]);
    return ApiResponse.success(res, "Sitemap entries", {
      districts: districts.map(({ slug, updatedAt }) => ({ slug, updatedAt })),
      posts: posts.map(({ slug, type, updatedAt }) => ({ slug, type, updatedAt })),
      initiatives: initiatives.map(({ slug, districtSlug, updatedAt }) => ({
        slug,
        districtSlug,
        updatedAt,
      })),
    });
  });
}
