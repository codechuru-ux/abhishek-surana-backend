import { Admin } from "../models/Admin.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

/*
 * Creates the first admin from ADMIN_EMAIL / ADMIN_PASSWORD when the database
 * has none. Once any admin exists this does nothing, so a password changed in
 * the dashboard is never overwritten by the value in the environment.
 * The password is hashed with bcrypt by the Admin model before it is stored.
 */
export const ensureInitialAdmin = async () => {
  // Accounts from before the Super Admin role was named keep working under the new name.
  await Admin.updateMany({ role: { $in: ["admin", "super-admin"] } }, { $set: { role: "super_admin" } });
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) return;
  if (await Admin.exists({})) return;

  await Admin.create({
    name: env.ADMIN_NAME,
    email: env.ADMIN_EMAIL,
    password: env.ADMIN_PASSWORD,
    role: "super_admin",
  });
  logger.info("Initial admin account created from ADMIN_EMAIL / ADMIN_PASSWORD.");
};
