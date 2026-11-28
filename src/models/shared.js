import mongoose from "mongoose";

/*
 * An image uploaded to Cloudinary. Only the reference is stored here; the file
 * itself lives in Cloudinary. Each upload belongs to exactly one document.
 */
export const imageSchema = new mongoose.Schema(
  {
    url: { type: String, required: true },
    publicId: { type: String, required: true },
    width: { type: Number, default: null },
    height: { type: Number, default: null },
    format: { type: String, default: null },
    bytes: { type: Number, default: null },
    // When Cloudinary stored the file.
    uploadedAt: { type: Date, default: null },
  },
  { _id: false }
);

/* The image as the API returns it (or null). */
export const serializeImage = (image) =>
  image?.url
    ? {
        url: image.url,
        publicId: image.publicId,
        width: image.width ?? null,
        height: image.height ?? null,
        format: image.format ?? null,
        bytes: image.bytes ?? null,
        uploadedAt: image.uploadedAt ?? null,
      }
    : null;

export const idOf = (doc) => String(doc._id);
