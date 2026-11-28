import mongoose from "mongoose";
import { POSTING_STATE } from "../constants/index.js";
import { imageSchema } from "./shared.js";

/*
 * A posting: one district where the officer served. Its page lives at
 * /postings/:slug. Photos and Initiatives reference it by id.
 */
const districtSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    // Set once from the name; editing the name keeps the address.
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    state: { type: String, enum: [POSTING_STATE], default: POSTING_STATE },
    tagline: { type: String, trim: true, default: "", maxlength: 200 },
    designation: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, required: true, trim: true, maxlength: 5000 },
    heroImage: { type: imageSchema, default: null },
    isCurrent: { type: Boolean, default: false },
  },
  { timestamps: true }
);

/* The database itself refuses a second current posting. */
districtSchema.index(
  { isCurrent: 1 },
  { unique: true, partialFilterExpression: { isCurrent: true }, name: "one_current_posting" }
);
districtSchema.index({ isCurrent: -1, createdAt: -1 });
districtSchema.index({ "heroImage.publicId": 1 }, { sparse: true });

export const District = mongoose.model("District", districtSchema);
