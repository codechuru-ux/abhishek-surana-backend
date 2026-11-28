import crypto from "node:crypto";
import { env } from "../config/env.js";
import { Post } from "../models/Post.js";
import { PostReaction, PostView } from "../models/PostEngagement.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { ApiError } from "../utils/ApiError.js";
import { withTransaction } from "../utils/transaction.js";

/* Only a keyed hash of the visitor's random id is stored. */
const visitorKey = (visitorId) =>
  crypto.createHmac("sha256", env.SESSION_SECRET).update(`visitor:${visitorId}`).digest("base64url");

const isDuplicate = (error) => error?.code === 11000;

const counts = (post) => ({ heart: post?.reactions?.heart ?? 0, thumbsUp: post?.reactions?.thumbsUp ?? 0 });

const requirePost = async (postId, session = null) => {
  const post = await Post.findById(postId).session(session).select("_id views reactions").lean();
  if (!post) throw new ApiError(HTTP_STATUS.NOT_FOUND, "Post not found");
  return post;
};

/* Retries once when two requests of the same visitor race to create the same record. */
const onceMore = async (work) => {
  try {
    return await work();
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    return work();
  }
};

/* Counts one view unless this visitor was already counted for the post inside the window. */
const countView = (postId, visitor) => {
  const now = new Date();
  const expiresAt = new Date(now.getTime() + env.VIEW_DEDUP_HOURS * 60 * 60 * 1000);
  return onceMore(() =>
    withTransaction(async (session) => {
      const fresh = await PostView.findOneAndUpdate(
        { post: postId, visitor, expiresAt: { $lte: now } },
        { $set: { expiresAt } },
        { session }
      ).lean();
      let isNew = Boolean(fresh);
      if (!isNew && !(await PostView.exists({ post: postId, visitor }).session(session))) {
        await PostView.create([{ post: postId, visitor, expiresAt }], { session });
        isNew = true;
      }
      if (isNew) await Post.updateOne({ _id: postId }, { $inc: { views: 1 } }, { session });
      return isNew;
    })
  );
};

export class EngagementService {
  /*
   * Sets the visitor's reaction to "heart", "thumbsUp" or null (none). Each
   * visitor has at most one reaction per post, so sending the same one again
   * changes nothing and switching moves the count from one to the other.
   */
  static async setReaction(postId, visitorId, reaction) {
    const visitor = visitorKey(visitorId);
    await requirePost(postId);

    await onceMore(() =>
      withTransaction(async (session) => {
        const previous =
          reaction === null
            ? await PostReaction.findOneAndDelete({ post: postId, visitor }, { session }).lean()
            : await PostReaction.findOneAndUpdate(
                { post: postId, visitor },
                { $set: { reaction } },
                { upsert: true, new: false, session, runValidators: true }
              ).lean();

        const inc = {};
        if (previous?.reaction && previous.reaction !== reaction) inc[`reactions.${previous.reaction}`] = -1;
        if (reaction && previous?.reaction !== reaction) inc[`reactions.${reaction}`] = 1;
        if (Object.keys(inc).length) await Post.updateOne({ _id: postId }, { $inc: inc }, { session });
      })
    );

    return EngagementService.getReactions(postId, visitorId);
  }

  static async getReactions(postId, visitorId) {
    const post = await requirePost(postId);
    const own = visitorId
      ? await PostReaction.findOne({ post: postId, visitor: visitorKey(visitorId) })
          .select("reaction")
          .lean()
      : null;
    return { postId: String(postId), reactions: counts(post), myReaction: own?.reaction ?? null };
  }

  /* The visitor's reaction on each of several posts: Map(postId -> reaction). */
  static async reactionsOf(postIds, visitorId) {
    if (!visitorId || !postIds.length) return new Map();
    const rows = await PostReaction.find({ post: { $in: postIds }, visitor: visitorKey(visitorId) })
      .select("post reaction")
      .lean();
    return new Map(rows.map((row) => [String(row.post), row.reaction]));
  }

  /*
   * Counting rule: one view each time a visitor opens a post, but at most one
   * per visitor per post within VIEW_DEDUP_HOURS. Refreshing the page inside
   * that window does not add a view.
   */
  static async recordView(postId, visitorId) {
    await requirePost(postId);
    const counted = await countView(postId, visitorKey(visitorId));
    const post = await requirePost(postId);
    return { postId: String(postId), views: post.views, counted };
  }

  /*
   * The Blogs page: one call for the cards it has loaded and shown. Each post
   * follows the same rule as a single view. Ids of posts that no longer exist
   * are reported in `missing` and ignored.
   */
  static async recordViews(postIds, visitorId) {
    const ids = [...new Set(postIds)];
    const visitor = visitorKey(visitorId);
    const existing = await Post.find({ _id: { $in: ids } })
      .select("_id")
      .lean();
    const found = new Set(existing.map((post) => String(post._id)));
    const counted = new Map();
    for (const id of ids.filter((postId) => found.has(postId))) {
      counted.set(id, await countView(id, visitor));
    }
    const totals = await Post.find({ _id: { $in: [...found] } })
      .select("_id views")
      .lean();
    const viewsOf = new Map(totals.map((post) => [String(post._id), post.views]));
    return {
      views: [...counted].map(([postId, wasCounted]) => ({
        postId,
        views: viewsOf.get(postId) ?? 0,
        counted: wasCounted,
      })),
      missing: ids.filter((postId) => !found.has(postId)),
    };
  }
}
