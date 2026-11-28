import { PostService, serializePost } from "../services/post.service.js";
import { EngagementService } from "../services/engagement.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const label = (type) => (type === "article" ? "Article" : "Update");

export class PostController {
  /* ---------- Admin ---------- */

  static adminList = asyncHandler(async (req, res) => {
    const { docs, meta } = await PostService.list(req.validatedQuery);
    return ApiResponse.paginated(res, "Posts fetched", {
      items: docs.map((doc) => serializePost(doc)),
      meta,
    });
  });

  static adminGet = asyncHandler(async (req, res) =>
    ApiResponse.success(res, "Post fetched", serializePost(await PostService.get(req.validatedParams.id)))
  );

  static create = asyncHandler(async (req, res) => {
    const post = await PostService.create(req.body, req.file);
    return ApiResponse.created(res, `${label(post.type)} created`, serializePost(post));
  });

  static update = asyncHandler(async (req, res) => {
    const post = await PostService.update(req.validatedParams.id, req.body, req.file);
    return ApiResponse.success(res, `${label(post.type)} updated`, serializePost(post));
  });

  static remove = asyncHandler(async (req, res) => {
    const { post, media } = await PostService.remove(req.validatedParams.id);
    return ApiResponse.deleted(res, `${label(post.type)} deleted`, post._id, { type: post.type, media });
  });

  /* ---------- Public ---------- */

  static publicList = asyncHandler(async (req, res) => {
    const { visitorId, ...query } = req.validatedQuery;
    const { docs, meta } = await PostService.list(query);
    const mine = await EngagementService.reactionsOf(
      docs.map((doc) => doc._id),
      visitorId
    );
    const items = docs.map((doc) => serializePost(doc, { myReaction: mine.get(String(doc._id)) ?? null }));
    return ApiResponse.paginated(res, "Posts fetched", { items, meta });
  });

  static publicGet = asyncHandler(async (req, res) => {
    const post = await PostService.getBySlug(req.validatedParams.slug);
    const mine = await EngagementService.reactionsOf([post._id], req.validatedQuery.visitorId);
    return ApiResponse.success(
      res,
      "Post fetched",
      serializePost(post, { myReaction: mine.get(String(post._id)) ?? null })
    );
  });

  static stats = asyncHandler(async (req, res) =>
    ApiResponse.success(res, "Blog statistics", await PostService.stats())
  );

  static latest = asyncHandler(async (req, res) => {
    const { update, article } = await PostService.latest();
    const present = [update, article].filter(Boolean);
    const mine = await EngagementService.reactionsOf(
      present.map((post) => post._id),
      req.validatedQuery.visitorId
    );
    const shape = (post) =>
      post ? serializePost(post, { myReaction: mine.get(String(post._id)) ?? null }) : null;
    return ApiResponse.success(res, "Latest update and article", {
      update: shape(update),
      article: shape(article),
    });
  });

  static recordViews = asyncHandler(async (req, res) =>
    ApiResponse.success(
      res,
      "Views recorded",
      await EngagementService.recordViews(req.body.postIds, req.body.visitorId)
    )
  );

  static getReactions = asyncHandler(async (req, res) =>
    ApiResponse.success(
      res,
      "Reactions fetched",
      await EngagementService.getReactions(req.validatedParams.id, req.validatedQuery.visitorId)
    )
  );

  static setReaction = asyncHandler(async (req, res) =>
    ApiResponse.success(
      res,
      "Reaction saved",
      await EngagementService.setReaction(req.validatedParams.id, req.body.visitorId, req.body.reaction)
    )
  );

  static recordView = asyncHandler(async (req, res) =>
    ApiResponse.success(
      res,
      "View recorded",
      await EngagementService.recordView(req.validatedParams.id, req.body.visitorId)
    )
  );
}
