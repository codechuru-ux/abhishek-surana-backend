import mongoose from "mongoose";

/*
 * Cloudinary assets that no document uses any more but could not be deleted
 * (Cloudinary down, timeout). They are retried in the background, so a failed
 * deletion never leaves an orphaned image for good.
 */
const assetCleanupSchema = new mongoose.Schema(
  {
    publicId: { type: String, required: true, unique: true },
    attempts: { type: Number, default: 0 },
    lastError: { type: String, default: "" },
    nextAttemptAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true }
);

assetCleanupSchema.index({ nextAttemptAt: 1 });

export const AssetCleanup = mongoose.model("AssetCleanup", assetCleanupSchema);
