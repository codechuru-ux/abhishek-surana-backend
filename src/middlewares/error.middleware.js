import mongoose from "mongoose";
import { ApiError } from "../utils/ApiError.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { logger } from "../config/logger.js";

export const notFoundHandler = (req, res, next) => {
  next(new ApiError(HTTP_STATUS.NOT_FOUND, `Route not found: ${req.method} ${req.originalUrl}`));
};

export const errorHandler = (err, req, res, next) => {
  let error = err;

  if (!(error instanceof ApiError)) {
    let statusCode = HTTP_STATUS.INTERNAL_SERVER_ERROR;
    let message = "An unexpected internal error occurred";
    let errors = [];

    if (err instanceof mongoose.Error.CastError) {
      statusCode = HTTP_STATUS.BAD_REQUEST;
      message = `Invalid format for field: ${err.path}`;
    } else if (err.code === 11000) {
      statusCode = HTTP_STATUS.CONFLICT;
      const field = Object.keys(err.keyPattern || err.keyValue || {})[0] || "field";
      message = `A record with this ${field} already exists`;
      errors = [{ field, message }];
    } else if (
      [
        "MongoServerSelectionError",
        "MongoNetworkError",
        "MongooseServerSelectionError",
        "MongoNotConnectedError",
      ].includes(err.name) ||
      (err.name === "MongooseError" && /buffering timed out/i.test(err.message))
    ) {
      statusCode = HTTP_STATUS.SERVICE_UNAVAILABLE;
      message = "The database is not reachable right now. Please try again shortly.";
    } else if (err instanceof mongoose.Error.ValidationError) {
      statusCode = HTTP_STATUS.UNPROCESSABLE_ENTITY;
      message = "Database validation failed";
      errors = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
    } else if (err.status >= 400 && err.status < 500) {
      // Raised by Express itself: bad JSON, oversized body, undecodable address.
      statusCode = HTTP_STATUS.BAD_REQUEST;
      message = "The request could not be read";
    }

    error = new ApiError(statusCode, message, errors);
  }

  if (error.statusCode >= 500) {
    logger.error(`[CRITICAL] ${req.method} ${req.originalUrl} - ${err.message}`, { stack: err.stack });
  } else {
    logger.warn(`[WARN] ${req.method} ${req.originalUrl} - ${error.statusCode} - ${error.message}`);
  }

  // Never a stack trace or internal detail: those stay in the server log.
  const responsePayload = {
    success: false,
    message: error.message,
    errors: error.errors || [],
  };
  if (error.code && typeof error.code === "string") responsePayload.code = error.code;

  return res.status(error.statusCode).json(responsePayload);
};
