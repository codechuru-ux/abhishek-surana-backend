import { z } from "zod";

/*
 * Bodies may arrive as JSON or as multipart/form-data, where every value is a
 * string. These helpers accept both forms.
 */

export const objectId = z
  .string({ required_error: "Required", invalid_type_error: "Must be an id" })
  .trim()
  .regex(/^[a-f\d]{24}$/i, "Invalid id");

export const idParams = z.object({ id: objectId });

/* Trimmed text that must not be empty. */
export const requiredText = (label, max) =>
  z
    .string({ required_error: `${label} is required`, invalid_type_error: `${label} must be text` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} must be at most ${max} characters`);

/* Trimmed text that may be empty. */
export const optionalText = (label, max) =>
  z
    .string({ invalid_type_error: `${label} must be text` })
    .trim()
    .max(max, `${label} must be at most ${max} characters`);

export const booleanish = (label) =>
  z.preprocess(
    (value) =>
      value === "true" || value === "1" ? true : value === "false" || value === "0" ? false : value,
    z.boolean({ invalid_type_error: `${label} must be true or false` })
  );

/* An http(s) address, or null when the field is sent empty. */
export const optionalLink = z.preprocess(
  (value) => (value === "" || value === null ? null : value),
  z
    .string({ invalid_type_error: "Link must be text" })
    .trim()
    .max(2000, "Link must be at most 2000 characters")
    .refine((value) => {
      try {
        const url = new URL(value);
        return ["http:", "https:"].includes(url.protocol) && Boolean(url.hostname);
      } catch {
        return false;
      }
    }, "Enter a full web address starting with https://")
    .nullable()
);

const positiveInt = (label, max, fallback) =>
  z.preprocess(
    (value) => (value === undefined || value === "" ? fallback : value),
    z.coerce
      .number({ invalid_type_error: `${label} must be a number` })
      .int(`${label} must be a whole number`)
      .min(1, `${label} must be at least 1`)
      .max(max, `${label} must be at most ${max}`)
  );

/* ?page=&limit=&search= */
export const listQuery = ({ defaultLimit = 20, maxLimit = 50 } = {}) =>
  z.object({
    page: positiveInt("page", 100000, 1),
    limit: positiveInt("limit", maxLimit, defaultLimit),
    search: z.preprocess(
      (value) => (typeof value === "string" ? value.trim() || undefined : value),
      z.string({ invalid_type_error: "search must be text" }).max(100, "search is too long").optional()
    ),
  });

/* The anonymous id a visitor's browser generated (a UUID or random hex). */
export const visitorId = z
  .string({ required_error: "visitorId is required", invalid_type_error: "visitorId must be text" })
  .regex(/^[A-Za-z0-9_-]{16,64}$/, "visitorId is invalid");
