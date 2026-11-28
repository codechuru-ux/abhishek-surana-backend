import multer from "multer";
import { env } from "../config/env.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { IMAGE_MIME_TYPES } from "../constants/index.js";
import { ApiError } from "../utils/ApiError.js";
import { logger } from "../config/logger.js";

export const IMAGE_FIELD = "image";
const MAX_BYTES = Math.round(env.MAX_IMAGE_MB * 1024 * 1024);
const UNSUPPORTED = "Upload a JPEG, PNG, WebP, AVIF or GIF image.";

/* What the file's first bytes say it is; the declared type alone is not trusted. */
const sniff = (buffer) => {
  const ascii = (start, end) => buffer.subarray(start, end).toString("latin1");
  if (buffer.length < 12) return null;
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return "image/jpeg";
  if (buffer.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return "image/png";
  }
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(0, 6) === "GIF87a" || ascii(0, 6) === "GIF89a") return "image/gif";
  if (ascii(4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(8, 12))) return "image/avif";
  return null;
};

const parser = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_BYTES, files: 1, fields: 20, fieldSize: 64 * 1024, parts: 25 },
  fileFilter: (req, file, done) => {
    if (!IMAGE_MIME_TYPES.includes(file.mimetype)) {
      return done(
        new ApiError(
          HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE,
          UNSUPPORTED,
          [{ field: IMAGE_FIELD, message: UNSUPPORTED }],
          "UPLOAD_UNSUPPORTED_TYPE"
        )
      );
    }
    done(null, true);
  },
}).single(IMAGE_FIELD);

const MULTER_MESSAGES = {
  LIMIT_FILE_SIZE: [
    HTTP_STATUS.PAYLOAD_TOO_LARGE,
    `The image is too large. The limit is ${env.MAX_IMAGE_MB} MB.`,
  ],
  LIMIT_FILE_COUNT: [HTTP_STATUS.UNPROCESSABLE_ENTITY, "Upload one image at a time."],
  LIMIT_UNEXPECTED_FILE: [HTTP_STATUS.UNPROCESSABLE_ENTITY, `Send the image in the "${IMAGE_FIELD}" field.`],
  LIMIT_FIELD_VALUE: [HTTP_STATUS.PAYLOAD_TOO_LARGE, "A text field is too long."],
  LIMIT_FIELD_COUNT: [HTTP_STATUS.UNPROCESSABLE_ENTITY, "Too many form fields."],
  LIMIT_PART_COUNT: [HTTP_STATUS.UNPROCESSABLE_ENTITY, "Too many form fields."],
};

/*
 * Accepts multipart/form-data with at most one image in the "image" field (kept
 * in memory, never written to disk) plus text fields. JSON bodies pass through
 * untouched, so edits without a new image can be sent as JSON.
 */
const fail = (status, message, code) =>
  new ApiError(status, message, [{ field: IMAGE_FIELD, message }], code);

export const imageUpload = (req, res, next) => {
  parser(req, res, (error) => {
    if (error) {
      if (error instanceof ApiError) {
        logger.warn(`Upload refused ${req.method} ${req.originalUrl}: ${error.message}`);
        return next(error);
      }
      const known = MULTER_MESSAGES[error.code];
      if (known) {
        const [status, message] = known;
        logger.warn(`Upload refused ${req.method} ${req.originalUrl}: ${error.code}`);
        const code = error.code === "LIMIT_FILE_SIZE" ? "UPLOAD_TOO_LARGE" : "UPLOAD_INVALID_FORM";
        return next(new ApiError(status, message, [{ field: error.field || IMAGE_FIELD, message }], code));
      }
      // Truncated or malformed multipart body: the file was not received.
      logger.warn(`Multipart parsing failed ${req.method} ${req.originalUrl}: ${error.message}`);
      return next(
        fail(
          HTTP_STATUS.BAD_REQUEST,
          "The upload could not be read. Please choose the image again.",
          "UPLOAD_UNREADABLE"
        )
      );
    }

    // A file object turned into text (JSON.stringify(file) is "{}", or "[object File]") is not an upload.
    if (!req.file && req.body && Object.hasOwn(req.body, IMAGE_FIELD)) {
      logger.warn(`"${IMAGE_FIELD}" arrived as text, not as a file: ${req.method} ${req.originalUrl}`);
      return next(
        fail(
          HTTP_STATUS.UNPROCESSABLE_ENTITY,
          'The image must be sent as a file in multipart/form-data (FormData field "image").',
          "UPLOAD_NOT_A_FILE"
        )
      );
    }

    if (req.file) {
      if (!req.file.size || !req.file.buffer?.length) {
        return next(
          fail(HTTP_STATUS.UNPROCESSABLE_ENTITY, "The selected image file is empty.", "UPLOAD_EMPTY")
        );
      }
      const actual = sniff(req.file.buffer);
      if (!actual) {
        logger.warn(`Upload refused ${req.method} ${req.originalUrl}: content is not an image`);
        return next(fail(HTTP_STATUS.UNSUPPORTED_MEDIA_TYPE, UNSUPPORTED, "UPLOAD_UNSUPPORTED_TYPE"));
      }
      req.file.mimetype = actual;
    }
    next();
  });
};
