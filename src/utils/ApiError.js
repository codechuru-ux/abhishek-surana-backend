import { HTTP_STATUS } from "../constants/httpStatusCodes.js";

/*
 * `code` is an optional stable machine-readable reason (e.g. "UPLOAD_TIMEOUT")
 * that the frontend may switch on; `message` is safe to show to the user.
 */
export class ApiError extends Error {
  constructor(
    statusCode = HTTP_STATUS.INTERNAL_SERVER_ERROR,
    message = "Something went wrong",
    errors = [],
    code = undefined
  ) {
    super(message);
    this.statusCode = statusCode;
    this.errors = errors;
    this.code = code;
    this.success = false;

    Error.captureStackTrace(this, this.constructor);
  }
}
