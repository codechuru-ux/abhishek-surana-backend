import mongoose from "mongoose";
import { env } from "./env.js";
import { logger } from "./logger.js";
import { isLocalDatabase } from "../utils/database.js";

export const connectDB = async (retryCount = 5, delayMs = 5000) => {
  let attempts = 0;
  // Starting the server must never change the schema of a remote database: the migration does that.
  const manageSchema = env.NODE_ENV !== "production" && isLocalDatabase(env.MONGODB_URI);
  mongoose.set("autoIndex", manageSchema);
  mongoose.set("autoCreate", manageSchema);

  while (attempts < retryCount) {
    try {
      attempts++;
      logger.info(`Connecting to MongoDB (Attempt ${attempts}/${retryCount})...`);

      const conn = await mongoose.connect(env.MONGODB_URI, {
        autoIndex: manageSchema,
        autoCreate: manageSchema,
        serverSelectionTimeoutMS: 5000,
      });

      logger.info(`MongoDB connected: ${conn.connection.name}`);
      return conn;
    } catch (error) {
      logger.error(`MongoDB connection failed on attempt ${attempts}: ${error.message}`);
      if (attempts >= retryCount) {
        logger.error("Max retry attempts reached. Exiting application.");
        process.exit(1);
      }
      logger.info(`Waiting ${delayMs / 1000} seconds before next connection retry...`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
};

mongoose.connection.on("disconnected", () => {
  logger.warn("MongoDB connection lost. Reconnecting...");
});

mongoose.connection.on("error", (err) => {
  logger.error(`MongoDB connection runtime error: ${err.message}`);
});

export const isDbConnected = () => mongoose.connection.readyState === 1;

/*
 * Creates any missing index of every model (existing ones are left alone,
 * nothing is dropped). The unique indexes are what keep emails, slugs and the
 * single current posting unique, so a failure is reported loudly.
 */
export const ensureIndexes = async () => {
  const failures = [];
  for (const model of Object.values(mongoose.models)) {
    try {
      await model.createIndexes();
    } catch (error) {
      failures.push(`${model.modelName}: ${error.message}`);
    }
  }
  if (failures.length) logger.error(`Some database indexes could not be created: ${failures.join("; ")}`);
  else logger.info("Database indexes are in place.");
  return failures;
};
