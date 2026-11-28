import slugifyLib from "slugify";

export const generateSlug = (text) =>
  slugifyLib(String(text || ""), {
    lower: true,
    strict: true,
    trim: true,
    remove: /[*+~.()'"!:@]/g,
  })
    .slice(0, 80)
    .replace(/-+$/, "");

/*
 * A slug not yet used by `Model` within `scope`. Text without Latin letters
 * (e.g. a Hindi title) slugifies to "", so `fallback` plus a short time-based
 * suffix is used instead.
 */
export const uniqueSlug = async (Model, text, { fallback = "item", scope = {}, reserved = [] } = {}) => {
  const base = generateSlug(text) || `${fallback}-${Date.now().toString(36)}`;
  let slug = base;
  let suffix = 2;
  // `reserved` are fixed API path words (e.g. /posts/stats) that a slug must never shadow.
  while (reserved.includes(slug) || (await Model.exists({ ...scope, slug }))) slug = `${base}-${suffix++}`;
  return slug;
};
