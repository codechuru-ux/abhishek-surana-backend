import mongoose from "mongoose";
import { REACTION_TYPES } from "../constants/index.js";

/*
 * Visitors are anonymous. The browser sends a random id it generated itself;
 * only a keyed hash of that id is stored, never an IP address or the id itself.
 */

/* One reaction per visitor per post. Changing it replaces the old one. */
const postReactionSchema = new mongoose.Schema(
  {
    post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", required: true },
    visitor: { type: String, required: true },
    reaction: { type: String, enum: REACTION_TYPES, required: true },
  },
  { timestamps: true }
);

postReactionSchema.index({ post: 1, visitor: 1 }, { unique: true });

export const PostReaction = mongoose.model("PostReaction", postReactionSchema);

/*
 * "This visitor was already counted for this post" until `expiresAt`. A view
 * opened again inside that window is not counted. The TTL index removes old
 * records; the service also compares the date, since the TTL sweep runs only
 * about once a minute.
 */
const postViewSchema = new mongoose.Schema({
  post: { type: mongoose.Schema.Types.ObjectId, ref: "Post", required: true },
  visitor: { type: String, required: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } },
});

postViewSchema.index({ post: 1, visitor: 1 }, { unique: true });

export const PostView = mongoose.model("PostView", postViewSchema);
