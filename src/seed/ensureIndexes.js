import mongoose from "mongoose";
import { env } from "../config/env.js";
import { ensureIndexes } from "../config/db.js";
import { logger } from "../config/logger.js";
import "../models/index.js";

/* npm run db:indexes — creates missing indexes (the server also does this on start). */
mongoose.set("autoIndex", false);
await mongoose.connect(env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
const failures = await ensureIndexes();
await mongoose.disconnect();
logger.info(failures.length ? "Finished with errors." : "Done.");
process.exit(failures.length ? 1 : 0);
