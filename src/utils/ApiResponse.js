import { HTTP_STATUS } from "../constants/httpStatusCodes.js";

/*
 * Every success response is { success: true, message, data } and every list
 * adds meta: { page, limit, total, totalPages }. Errors are produced by the
 * error middleware as { success: false, message, errors: [{ field, message }] }.
 */
export class ApiResponse {
  static success(res, message = "Operation successful", data = null, statusCode = HTTP_STATUS.OK) {
    return res.status(statusCode).json({ success: true, message, data });
  }

  static created(res, message, data) {
    return ApiResponse.success(res, message, data, HTTP_STATUS.CREATED);
  }

  static paginated(res, message, { items, meta }) {
    return res.status(HTTP_STATUS.OK).json({ success: true, message, data: items, meta });
  }

  static deleted(res, message, id, extra = {}) {
    return ApiResponse.success(res, message, { id: String(id), deleted: true, ...extra });
  }
}
