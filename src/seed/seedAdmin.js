import mongoose from "mongoose";
import { Admin } from "../models/Admin.js";
import { AdminSession } from "../models/AdminSession.js";
import { env } from "../config/env.js";
import { logger } from "../config/logger.js";

/*
 *   npm run seed:admin                       create the admin from ADMIN_EMAIL / ADMIN_PASSWORD
 *   npm run seed:admin -- --reset-password   set that admin's password to ADMIN_PASSWORD and
 *                                            sign out every session (if the password is lost)
 * The password is never printed.
 */
const reset = process.argv.includes("--reset-password");

const seed = async () => {
  try {
    const email = env.ADMIN_EMAIL?.toLowerCase();
    const password = env.ADMIN_PASSWORD;
    const name = env.ADMIN_NAME;

    if (!email || !password) {
      logger.error("Please define ADMIN_EMAIL and ADMIN_PASSWORD in your .env file to run the seed script.");
      process.exit(1);
    }

    mongoose.set("autoIndex", false);
    mongoose.set("autoCreate", false);
    await mongoose.connect(env.MONGODB_URI, { autoIndex: false, autoCreate: false });
    logger.info("Connected to MongoDB for admin seeding...");

    const existingAdmin = await Admin.findOne({ email });
    if (existingAdmin && reset) {
      existingAdmin.password = password;
      await existingAdmin.save();
      await AdminSession.deleteMany({ admin: existingAdmin._id });
      logger.info(`Password for [${email}] reset; all of its sessions were signed out.`);
    } else if (existingAdmin) {
      logger.info(`Admin user with email ${email} already exists. No actions required.`);
    } else {
      await Admin.createIndexes();
      await Admin.create({
        name,
        email,
        password,
        role: "super_admin",
      });
      logger.info(`Admin user [${email}] created successfully.`);
    }

    await mongoose.connection.close();
    logger.info("Database connection closed.");
    process.exit(0);
  } catch (error) {
    logger.error(`Seeding failed: ${error.message}`);
    process.exit(1);
  }
};

seed();
