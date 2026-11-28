/* Pagination metadata used by every list response. */
export const pageMeta = ({ page, limit }, total) => ({
  page,
  limit,
  total,
  totalPages: Math.max(1, Math.ceil(total / limit)),
});

export const skipFor = ({ page, limit }) => (page - 1) * limit;

/* A case-insensitive "contains" match on user text, with regex characters escaped. */
export const containsText = (text) => new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
