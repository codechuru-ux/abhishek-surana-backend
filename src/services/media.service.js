import { cloudinary, cloudinaryConfigProblem } from "../config/cloudinary.js";
import { cloudinaryTransport } from "./cloudinaryTransport.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { AssetCleanup } from "../models/AssetCleanup.js";
import { Post } from "../models/Post.js";
import { District } from "../models/District.js";
import { Photo } from "../models/Photo.js";
import { Initiative } from "../models/Initiative.js";
import { ApiError } from "../utils/ApiError.js";

const UPLOAD_TIMEOUT_MS = 60_000;
const RETRY_EVERY_MS = 10 * 60_000;
const MAX_BACKOFF_MS = 24 * 60 * 60_000;

/* Only assets this API uploaded (inside CLOUDINARY_FOLDER) are ever deleted. */
const isManaged = (publicId) =>
  typeof publicId === "string" &&
  publicId.startsWith(`${env.CLOUDINARY_FOLDER}/`) &&
  !publicId.includes("..");

/* Every place a Cloudinary public id can be referenced. */
const isReferenced = async (publicId) => {
  const found = await Promise.all([
    Post.exists({ "image.publicId": publicId }),
    District.exists({ "heroImage.publicId": publicId }),
    Photo.exists({ "image.publicId": publicId }),
    Initiative.exists({ "image.publicId": publicId }),
  ]);
  return found.some(Boolean);
};

/* Cloudinary's message, shortened; it never contains the API secret. */
const describe = (error) =>
  String(error?.message || error?.error?.message || error || "unknown error").slice(0, 300);

/*
 * The last known state of the Cloudinary connection, for /api/health:
 * "unchecked" | "ok" | "misconfigured" | "rejected" | "unreachable".
 */
const connection = {
  status: cloudinaryConfigProblem ? "misconfigured" : "unchecked",
  reason: cloudinaryConfigProblem,
  checkedAt: null,
};
const remember = (status, reason = null) =>
  Object.assign(connection, { status, reason, checkedAt: new Date() });

const isTimeout = (error) =>
  error?.name === "TimeoutError" ||
  error?.http_code === 499 ||
  /timed? ?out|ETIMEDOUT|ESOCKETTIMEDOUT/i.test(describe(error));
const isNetwork = (error) =>
  /ECONNRESET|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|socket hang up/i.test(describe(error));

/* Turns a Cloudinary failure into a safe API error, after logging the real reason. */
const uploadError = (error) => {
  const reason = describe(error);
  const status = error?.http_code;

  if (status === 401 || status === 403) {
    remember("rejected", reason);
    const hint = /missing permissions/i.test(reason)
      ? "The API key in CLOUDINARY_API_KEY is not allowed to upload. In the Cloudinary console (Settings → API Keys) use a key with upload/create permission, or give this key that permission."
      : /cloud_name/i.test(reason)
        ? "CLOUDINARY_CLOUD_NAME does not match this API key; copy the Cloud name from the Cloudinary dashboard."
        : "Check CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET.";
    logger.error(`Cloudinary refused the upload (${status}: ${reason}). ${hint}`);
    return new ApiError(
      HTTP_STATUS.SERVICE_UNAVAILABLE,
      "Image uploads are not set up correctly on the server. Please contact the site administrator.",
      [{ field: "image", message: "Image storage refused the server's credentials" }],
      "UPLOAD_NOT_CONFIGURED"
    );
  }
  if (isTimeout(error)) {
    logger.error(`Cloudinary upload timed out: ${reason}`);
    return new ApiError(
      HTTP_STATUS.GATEWAY_TIMEOUT,
      "The image upload took too long. Please try again.",
      [{ field: "image", message: "The upload timed out" }],
      "UPLOAD_TIMEOUT"
    );
  }
  if (status === 400) {
    logger.warn(`Cloudinary refused the file: ${reason}`);
    return new ApiError(
      HTTP_STATUS.UNPROCESSABLE_ENTITY,
      "This image could not be processed. Try saving it as JPEG or PNG and upload it again.",
      [{ field: "image", message: "The image could not be processed" }],
      "UPLOAD_REJECTED"
    );
  }
  if (isNetwork(error)) remember("unreachable", reason);
  logger.error(`Cloudinary upload failed${status ? ` (${status})` : ""}: ${reason}`);
  return new ApiError(
    HTTP_STATUS.BAD_GATEWAY,
    "The image could not be uploaded. Please try again.",
    [{ field: "image", message: "The upload to image storage failed" }],
    "UPLOAD_FAILED"
  );
};

const invalidResult = (detail) => {
  logger.error(`Cloudinary returned an unusable upload result: ${detail}`);
  return new ApiError(
    HTTP_STATUS.BAD_GATEWAY,
    "The image could not be uploaded. Please try again.",
    [{ field: "image", message: "Image storage returned an invalid response" }],
    "UPLOAD_INVALID_RESPONSE"
  );
};

const destroyNow = async (publicId) => {
  const result = await cloudinaryTransport.destroy(publicId);
  // "not found" means it is already gone, which is what we want.
  if (!["ok", "not found"].includes(result?.result)) {
    throw new Error(`Cloudinary answered "${result?.result ?? "nothing"}"`);
  }
};

const queueRetry = async (publicId, error) => {
  try {
    const entry = await AssetCleanup.findOneAndUpdate(
      { publicId },
      { $inc: { attempts: 1 }, $set: { lastError: describe(error) } },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );
    const backoff = Math.min(2 ** entry.attempts * 60_000, MAX_BACKOFF_MS);
    await AssetCleanup.updateOne(
      { _id: entry._id },
      { $set: { nextAttemptAt: new Date(Date.now() + backoff) } }
    );
    return true;
  } catch (queueError) {
    logger.error(`Could not queue Cloudinary cleanup for ${publicId}: ${queueError.message}`);
    return false;
  }
};

export class MediaService {
  static connectionStatus() {
    return { ...connection };
  }

  /* Asks Cloudinary whether the credentials work. Never throws; the result is logged and kept for /health. */
  static async checkConnection() {
    if (cloudinaryConfigProblem) {
      logger.error(`Image uploads will fail: ${cloudinaryConfigProblem}`);
      return MediaService.connectionStatus();
    }
    try {
      await cloudinary.api.ping();
      remember("ok");
      logger.info("Cloudinary credentials accepted.");
    } catch (error) {
      const reason = describe(error);
      const status = error?.error?.http_code ?? error?.http_code;
      if (status === 401 || status === 403) {
        remember("rejected", reason);
        logger.error(
          `Image uploads will fail: Cloudinary rejected the credentials (${reason}). ` +
            "Check CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET."
        );
      } else {
        remember("unreachable", reason);
        logger.warn(`Cloudinary could not be reached at start-up: ${reason}`);
      }
    }
    return MediaService.connectionStatus();
  }

  /*
   * Uploads one validated image (from the upload middleware) into
   * <CLOUDINARY_FOLDER>/<folder> and resolves only once Cloudinary has stored
   * it. Returns the reference to save in MongoDB.
   */
  static async uploadImage(file, folder) {
    if (!file?.buffer?.length) {
      throw new ApiError(
        HTTP_STATUS.UNPROCESSABLE_ENTITY,
        "The selected image file is empty.",
        [{ field: "image", message: "The selected image file is empty" }],
        "UPLOAD_EMPTY"
      );
    }
    if (cloudinaryConfigProblem) {
      logger.error(`Upload refused before contacting Cloudinary: ${cloudinaryConfigProblem}`);
      throw new ApiError(
        HTTP_STATUS.SERVICE_UNAVAILABLE,
        "Image uploads are not set up correctly on the server. Please contact the site administrator.",
        [{ field: "image", message: "Image storage is not configured" }],
        "UPLOAD_NOT_CONFIGURED"
      );
    }

    const targetFolder = `${env.CLOUDINARY_FOLDER}/${folder}`;
    let result;
    try {
      result = await cloudinaryTransport.upload(file.buffer, {
        folder: targetFolder,
        timeoutMs: UPLOAD_TIMEOUT_MS,
      });
    } catch (error) {
      throw uploadError(error);
    }

    if (!result || typeof result !== "object") throw invalidResult("empty result");
    if (typeof result.secure_url !== "string" || !result.secure_url.startsWith("https://")) {
      throw invalidResult("no https secure_url");
    }
    if (typeof result.public_id !== "string" || !result.public_id.startsWith(`${targetFolder}/`)) {
      // Not ours to keep: remove it rather than leave an orphan.
      if (isManaged(result.public_id)) await MediaService.discard(result.public_id);
      throw invalidResult("public_id outside the upload folder");
    }

    remember("ok");
    return {
      url: result.secure_url,
      publicId: result.public_id,
      width: result.width ?? null,
      height: result.height ?? null,
      format: result.format ?? null,
      bytes: result.bytes ?? null,
      uploadedAt: result.created_at ? new Date(result.created_at) : new Date(),
    };
  }

  /*
   * Deletes assets that the database no longer references. Call it only after
   * the database change has succeeded. A Cloudinary failure does not undo that
   * change: the asset is queued and retried in the background, and the result
   * says so ({ deleted, queued, kept }), so callers can report it.
   */
  static async discard(...publicIds) {
    const ids = [...new Set(publicIds.flat().filter(isManaged))];
    const outcome = { deleted: 0, queued: 0, kept: 0 };
    await Promise.all(
      ids.map(async (publicId) => {
        try {
          if (await isReferenced(publicId)) {
            outcome.kept++;
            return;
          }
          await destroyNow(publicId);
          outcome.deleted++;
        } catch (error) {
          logger.error(`Cloudinary deletion failed [${publicId}], queued for retry: ${describe(error)}`);
          await queueRetry(publicId, error);
          outcome.queued++;
        }
      })
    );
    return outcome;
  }

  /* For a fresh upload whose database write failed: it was never referenced. */
  static async discardUpload(image) {
    if (image?.publicId) return MediaService.discard(image.publicId);
    return { deleted: 0, queued: 0, kept: 0 };
  }

  /* Retries queued deletions whose time has come. */
  static async retryPending({ limit = 50 } = {}) {
    const due = await AssetCleanup.find({ nextAttemptAt: { $lte: new Date() } })
      .sort({ nextAttemptAt: 1 })
      .limit(limit)
      .lean();
    let deleted = 0;
    for (const entry of due) {
      try {
        if (!(await isReferenced(entry.publicId))) await destroyNow(entry.publicId);
        await AssetCleanup.deleteOne({ _id: entry._id });
        deleted++;
      } catch (error) {
        await queueRetry(entry.publicId, error);
      }
    }
    return { attempted: due.length, deleted };
  }

  static async pendingCount() {
    return AssetCleanup.countDocuments();
  }

  static startCleanupWorker() {
    const run = () =>
      MediaService.retryPending().catch((error) =>
        logger.error(`Cloudinary cleanup run failed: ${error.message}`)
      );
    run();
    setInterval(run, RETRY_EVERY_MS).unref();
  }
}
