/* Blog content types: one collection, told apart by `type`. */
export const POST_TYPES = ["update", "article"];

/* The two public reactions. The API names are stable; the frontend shows ❤️ and 👍. */
export const REACTION_TYPES = ["heart", "thumbsUp"];

/* The site's two colour themes (the frontend's light and dark palettes). */
export const THEMES = ["light", "dark"];
export const DEFAULT_THEME = "light";

/* Every posting is in Rajasthan; the admin never enters the state. */
export const POSTING_STATE = "Rajasthan";

export const ADMIN_ROLES = ["super_admin"];
export const ADMIN_STATUS = ["active", "disabled"];

/* Image formats accepted for upload. */
export const IMAGE_MIME_TYPES = ["image/jpeg", "image/png", "image/webp", "image/avif", "image/gif"];

/* Cloudinary sub-folders, one per kind of owner. */
export const UPLOAD_FOLDERS = {
  post: "posts",
  district: "districts",
  photo: "photos",
  initiative: "initiatives",
};
