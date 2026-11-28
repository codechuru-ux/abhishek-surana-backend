import mongoose from "mongoose";
import { imageSchema } from "./shared.js";

/* An initiative from one district, shown as a card that opens a detailed popup. */
const initiativeSchema = new mongoose.Schema(
  {
    district: { type: mongoose.Schema.Types.ObjectId, ref: "District", required: true },
    districtSlug: { type: String, required: true },
    // Unique within its district; set once from the title, for /postings/:district/initiatives/:slug.
    slug: { type: String, required: true, lowercase: true, trim: true },
    image: { type: imageSchema, required: true },
    title: { type: String, required: true, trim: true, maxlength: 160 },
    tagline: { type: String, required: true, trim: true, maxlength: 240 },
    description: { type: String, required: true, trim: true, maxlength: 10000 },
  },
  { timestamps: true }
);

initiativeSchema.index({ district: 1, slug: 1 }, { unique: true });
// Lists and the "latest initiative of each district" query.
initiativeSchema.index({ district: 1, createdAt: -1, _id: -1 });
initiativeSchema.index({ "image.publicId": 1 });

export const Initiative = mongoose.model("Initiative", initiativeSchema);
