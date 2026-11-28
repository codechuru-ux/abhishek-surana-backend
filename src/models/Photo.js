import mongoose from "mongoose";
import { imageSchema } from "./shared.js";

/*
 * A photograph from a district. The public Gallery and the district's Photos
 * section both read this one collection.
 */
const photoSchema = new mongoose.Schema(
  {
    district: { type: mongoose.Schema.Types.ObjectId, ref: "District", required: true },
    // Copy of the district's slug (slugs never change), for links without a lookup.
    districtSlug: { type: String, required: true },
    image: { type: imageSchema, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    description: { type: String, required: true, trim: true, maxlength: 2000 },
  },
  { timestamps: true }
);

photoSchema.index({ district: 1, createdAt: -1, _id: -1 });
photoSchema.index({ createdAt: -1, _id: -1 });
photoSchema.index({ "image.publicId": 1 });

export const Photo = mongoose.model("Photo", photoSchema);
