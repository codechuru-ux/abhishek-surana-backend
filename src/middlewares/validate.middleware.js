import { ApiError } from "../utils/ApiError.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { logger } from "../config/logger.js";

/*
 * Validates { body, params, query } against a Zod schema. Errors name the
 * failing field (e.g. "photos.1.caption") so the admin can point at it.
 * Request values are never logged — they may contain passwords.
 */
export const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse({
    body: req.body,
    params: req.params,
    query: req.query,
  });

  if (result.success) {
    if (result.data.body !== undefined) req.body = result.data.body;
    if (result.data.query !== undefined) req.validatedQuery = result.data.query;
    if (result.data.params !== undefined) req.validatedParams = result.data.params;
    return next();
  }

  const errors = result.error.issues.map((issue) => ({
    field: issue.path.filter((part) => !["body", "query", "params"].includes(part)).join("."),
    message: issue.message,
  }));

  logger.warn(
    `Validation failed ${req.method} ${req.baseUrl}${req.path}: ${errors
      .map((e) => e.field || "form")
      .join(", ")}`
  );

  return next(
    new ApiError(HTTP_STATUS.UNPROCESSABLE_ENTITY, "Please correct the highlighted fields", errors)
  );
};
