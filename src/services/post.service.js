import { Post } from "../models/Post.js";
import { PostReaction, PostView } from "../models/PostEngagement.js";
import { serializeImage, idOf } from "../models/shared.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { UPLOAD_FOLDERS } from "../constants/index.js";
import { ApiError } from "../utils/ApiError.js";
import { containsText, pageMeta, skipFor } from "../utils/pagination.js";
import { uniqueSlug } from "../utils/slugify.js";
import { withTransaction } from "../utils/transaction.js";
import { MediaService } from "./media.service.js";

export const serializePost = (post, extra = {}) => ({
  id: idOf(post),
  type: post.type,
  title: post.title,
  slug: post.slug,
  description: post.description,
  image: serializeImage(post.image),
  link: post.link || null,
  views: post.views ?? 0,
  reactions: { heart: post.reactions?.heart ?? 0, thumbsUp: post.reactions?.thumbsUp ?? 0 },
  createdAt: post.createdAt,
  updatedAt: post.updatedAt,
  ...extra,
});

/* Paths under /api/posts that a post slug must not take. */
const RESERVED_SLUGS = ["stats", "latest", "views"];

const notFound = () => new ApiError(HTTP_STATUS.NOT_FOUND, "Post not found");

const isDuplicateSlug = (error) => error?.code === 11000 && Object.hasOwn(error.keyPattern || {}, "slug");

export class PostService {
  /* Newest first, one type at a time, optionally filtered by title. */
  static async list({ type, search, page, limit }) {
    const filter = { type };
    if (search) filter.title = containsText(search);
    const [docs, total] = await Promise.all([
      Post.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skipFor({ page, limit })).limit(limit).lean(),
      Post.countDocuments(filter),
    ]);
    return { docs, meta: pageMeta({ page, limit }, total) };
  }

  /* Totals per type, counted from the posts that exist (deleted posts are gone). */
  static async stats() {
    const rows = await Post.aggregate([{ $group: { _id: "$type", n: { $sum: 1 } } }]);
    const count = (type) => rows.find((row) => row._id === type)?.n ?? 0;
    return {
      updates: count("update"),
      articles: count("article"),
      total: count("update") + count("article"),
    };
  }

  /* The newest Update and the newest Article, each chosen on its own (or null). */
  static async latest() {
    const newest = (type) => Post.findOne({ type }).sort({ createdAt: -1, _id: -1 }).lean();
    const [update, article] = await Promise.all([newest("update"), newest("article")]);
    return { update, article };
  }

  static async get(id) {
    const post = await Post.findById(id).lean();
    if (!post) throw notFound();
    return post;
  }

  static async getBySlug(slug) {
    const post = await Post.findOne({ slug: String(slug).toLowerCase() }).lean();
    if (!post) throw notFound();
    return post;
  }

  static async create({ type, title, description, link }, file) {
    const image = file ? await MediaService.uploadImage(file, UPLOAD_FOLDERS.post) : null;
    try {
      for (let attempt = 0; ; attempt++) {
        const slug = await uniqueSlug(Post, title, { fallback: type, reserved: RESERVED_SLUGS });
        try {
          const post = await Post.create({ type, title, slug, description, link: link ?? null, image });
          return post.toObject();
        } catch (error) {
          // Two posts with the same title saved at the same moment: pick the next free slug.
          if (!isDuplicateSlug(error) || attempt >= 3) throw error;
        }
      }
    } catch (error) {
      await MediaService.discardUpload(image);
      throw error;
    }
  }

  /*
   * Changes only the fields that were sent. A new image replaces the old one,
   * `removeImage` drops it; the old Cloudinary asset is deleted only after the
   * database no longer points at it.
   */
  static async update(id, { title, description, link, removeImage }, file) {
    await PostService.get(id);
    const image = file ? await MediaService.uploadImage(file, UPLOAD_FOLDERS.post) : undefined;

    const set = {};
    if (title !== undefined) set.title = title;
    if (description !== undefined) set.description = description;
    if (link !== undefined) set.link = link;
    if (image) set.image = image;
    else if (removeImage) set.image = null;

    let before;
    try {
      before = await Post.findOneAndUpdate(
        { _id: id },
        { $set: set },
        { new: false, runValidators: true }
      ).lean();
    } catch (error) {
      await MediaService.discardUpload(image);
      throw error;
    }
    if (!before) {
      await MediaService.discardUpload(image);
      throw notFound();
    }

    if ("image" in set && before.image?.publicId) await MediaService.discard(before.image.publicId);
    return PostService.get(id);
  }

  /* Removes the post, its reactions and view records, then its image. */
  static async remove(id) {
    const post = await withTransaction(async (session) => {
      const deleted = await Post.findOneAndDelete({ _id: id }, { session }).lean();
      if (deleted) {
        await PostReaction.deleteMany({ post: deleted._id }, { session });
        await PostView.deleteMany({ post: deleted._id }, { session });
      }
      return deleted;
    });
    if (!post) throw notFound();
    const media = await MediaService.discard(post.image?.publicId);
    return { post, media };
  }
}
