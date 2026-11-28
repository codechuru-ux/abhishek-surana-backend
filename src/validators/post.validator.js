import { z } from "zod";
import { POST_TYPES, REACTION_TYPES } from "../constants/index.js";
import {
  booleanish,
  idParams,
  listQuery,
  objectId,
  optionalLink,
  requiredText,
  visitorId,
} from "./common.js";

const postType = z.enum(POST_TYPES, {
  errorMap: () => ({ message: 'type must be "update" or "article"' }),
});

const title = requiredText("Title", 200);
const description = requiredText("Description", 20000);

export const createPostSchema = z.object({
  body: z.object({
    type: postType,
    title,
    description,
    link: optionalLink.optional().default(null),
  }),
});

/* Only the fields that are sent change. The type of a post never changes. */
export const updatePostSchema = z.object({
  params: idParams,
  body: z.object({
    title: title.optional(),
    description: description.optional(),
    link: optionalLink.optional(),
    removeImage: booleanish("removeImage").optional().default(false),
  }),
});

export const adminListPostsSchema = z.object({
  query: listQuery().extend({ type: postType.optional().default("update") }),
});

export const publicListPostsSchema = z.object({
  query: listQuery({ defaultLimit: 10, maxLimit: 50 }).extend({
    type: postType.optional().default("update"),
    visitorId: visitorId.optional(),
  }),
});

export const postIdSchema = z.object({ params: idParams });

export const postSlugSchema = z.object({
  params: z.object({ slug: z.string().trim().min(1).max(120) }),
  query: z.object({ visitorId: visitorId.optional() }),
});

export const reactionQuerySchema = z.object({
  params: idParams,
  query: z.object({ visitorId: visitorId.optional() }),
});

export const setReactionSchema = z.object({
  params: idParams,
  body: z.object({
    visitorId,
    reaction: z
      .enum(REACTION_TYPES, {
        errorMap: () => ({ message: 'reaction must be "heart", "thumbsUp" or null' }),
      })
      .nullable(),
  }),
});

export const latestPostsSchema = z.object({
  query: z.object({ visitorId: visitorId.optional() }),
});

/* The posts a Blogs page has loaded and shown: at most one page of 50. */
export const batchViewSchema = z.object({
  body: z.object({
    visitorId,
    postIds: z
      .array(objectId, {
        required_error: "postIds is required",
        invalid_type_error: "postIds must be a list of ids",
      })
      .min(1, "Send at least one post id")
      .max(50, "Send at most 50 post ids at a time"),
  }),
});

export const viewSchema = z.object({
  params: idParams,
  body: z.object({ visitorId }),
});
