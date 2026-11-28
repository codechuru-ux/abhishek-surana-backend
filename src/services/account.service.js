import { Admin } from "../models/Admin.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { ApiError } from "../utils/ApiError.js";
import { SessionService } from "./session.service.js";

export class AccountService {
  /*
   * Checks the current password, stores a bcrypt hash of the new one and signs
   * out every other browser. The session that made the change stays signed in.
   */
  static async changePassword(adminId, sessionToken, { currentPassword, newPassword }) {
    const admin = await Admin.findById(adminId).select("+password");
    if (!admin) throw new ApiError(HTTP_STATUS.UNAUTHORIZED, "Please sign in again.");

    if (!(await admin.comparePassword(currentPassword))) {
      const message = "The current password is incorrect";
      throw new ApiError(HTTP_STATUS.UNPROCESSABLE_ENTITY, message, [{ field: "currentPassword", message }]);
    }

    admin.password = newPassword;
    await admin.save();
    const signedOut = await SessionService.destroyAllFor(admin._id, sessionToken);
    return { otherSessionsEnded: signedOut };
  }
}
