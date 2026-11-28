import { z } from "zod";
import { booleanish, idParams, listQuery, objectId, optionalText, requiredText } from "./common.js";

const fields = {
  name: requiredText("District name", 80),
  isCurrent: booleanish("Set as current"),
  tagline: optionalText("Tagline", 200),
  designation: requiredText("Post / designation", 160),
  description: requiredText("Description", 5000),
};

export const createDistrictSchema = z.object({
  body: z.object({
    name: fields.name,
    isCurrent: fields.isCurrent.optional().default(false),
    tagline: fields.tagline.optional().default(""),
    designation: fields.designation,
    description: fields.description,
  }),
});

export const updateDistrictSchema = z.object({
  params: idParams,
  body: z.object({
    name: fields.name.optional(),
    isCurrent: fields.isCurrent.optional(),
    tagline: fields.tagline.optional(),
    designation: fields.designation.optional(),
    description: fields.description.optional(),
    removeImage: booleanish("removeImage").optional().default(false),
  }),
});

export const districtIdSchema = z.object({ params: idParams });

export const adminListDistrictsSchema = z.object({
  query: listQuery({ defaultLimit: 50, maxLimit: 100 }),
});

const slug = z.string().trim().toLowerCase().min(1).max(120);

export const districtSlugSchema = z.object({ params: z.object({ slug }) });

export const districtContentQuerySchema = z.object({
  params: z.object({ slug }),
  query: listQuery({ defaultLimit: 24, maxLimit: 60 }),
});

export const districtInitiativeSchema = z.object({
  params: z.object({ slug, initiativeSlug: slug }),
});

/* Photos and Initiatives in the admin are always listed for one district. */
export const adminDistrictContentQuery = z.object({
  query: listQuery({ defaultLimit: 24, maxLimit: 60 }).extend({
    district: objectId.describe("district"),
  }),
});
