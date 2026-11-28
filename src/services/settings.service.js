import { Settings } from "../models/Settings.js";
import { THEMES, DEFAULT_THEME } from "../constants/index.js";

const serialize = (settings) => ({
  theme: settings?.theme ?? DEFAULT_THEME,
  themes: THEMES,
  updatedAt: settings?.updatedAt ?? null,
});

export class SettingsService {
  /* Never writes: before the first save the defaults are returned. */
  static async get() {
    return serialize(await Settings.findOne({ key: "site" }).lean());
  }

  static async update({ theme }) {
    const saved = await Settings.findOneAndUpdate(
      { key: "site" },
      { $set: { theme } },
      { new: true, upsert: true, runValidators: true, setDefaultsOnInsert: true }
    ).lean();
    return serialize(saved);
  }
}
