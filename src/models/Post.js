import mongoose from "mongoose";
import { POST_TYPES } from "../constants/index.js";
import { imageSchema } from "./shared.js";

/*
 * My Blog: an Update or an Article. Both have the same four fields; `type`
 * keeps them apart in every list and search. `views` and `reactions` are
 * counters kept in step with the PostView / PostReaction records.
 */
const postSchema = new mongoose.Schema(
  {
    type: { type: String, enum: POST_TYPES, required: true },
    title: { type: String, required: true, trim: true, maxlength: 200 },
    // Set once from the title and never changed, so links keep working after an edit.
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    description: { type: String, required: true, trim: true, maxlength: 20000 },
    image: { type: imageSchema, default: null },
    link: { type: String, default: null, trim: true, maxlength: 2000 },
    views: { type: Number, default: 0, min: 0 },
    reactions: {
      heart: { type: Number, default: 0, min: 0 },
      thumbsUp: { type: Number, default: 0, min: 0 },
    },
  },
  { timestamps: true }
);

postSchema.index({ type: 1, createdAt: -1, _id: -1 });
postSchema.index({ "image.publicId": 1 }, { sparse: true });

export const Post = mongoose.model("Post", postSchema);
