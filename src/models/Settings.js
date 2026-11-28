import mongoose from "mongoose";
import { THEMES, DEFAULT_THEME } from "../constants/index.js";

/* Website-wide settings: a single document with key "site". */
const settingsSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, default: "site", enum: ["site"] },
    theme: { type: String, enum: THEMES, default: DEFAULT_THEME },
  },
  { timestamps: true }
);

export const Settings = mongoose.model("Settings", settingsSchema, "settings");
