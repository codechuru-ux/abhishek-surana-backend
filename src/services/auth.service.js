import bcrypt from "bcrypt";
import { Admin, isActiveSuperAdmin } from "../models/Admin.js";
import { ApiError } from "../utils/ApiError.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { SessionService } from "./session.service.js";

/* Compared against when the email is unknown, so both failures take the same time. */
let unknownAccountHash;

/* The only admin fields a response ever carries. */
export const publicAdmin = (admin) => ({
  id: String(admin._id),
  name: admin.name,
  email: admin.email,
  role: "super_admin",
  status: admin.status ?? "active",
  passwordChangedAt: admin.passwordChangedAt ?? null,
});

export class AuthService {
  /* Returns the admin and a new session token, or one generic error for any wrong detail. */
  static async login(email, password, userAgent) {
    const admin = await Admin.findOne({ email }).select("+password");

    if (!admin) {
      unknownAccountHash ??= bcrypt.hash("no-such-account", 12);
      await bcrypt.compare(password, await unknownAccountHash);
      throw new ApiError(HTTP_STATUS.UNAUTHORIZED, "Invalid email or password.");
    }
    // A disabled account gets the same answer as a wrong password.
    if (!(await admin.comparePassword(password)) || !isActiveSuperAdmin(admin)) {
      throw new ApiError(HTTP_STATUS.UNAUTHORIZED, "Invalid email or password.");
    }

    const token = await SessionService.create(admin._id, userAgent);
    await Admin.updateOne({ _id: admin._id }, { $set: { lastLoginAt: new Date() } });
    return { admin: publicAdmin(admin), token };
  }
}
