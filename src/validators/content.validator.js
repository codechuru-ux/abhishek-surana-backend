import { z } from "zod";
import { idParams, listQuery, objectId, requiredText } from "./common.js";

/* Photos */

const photoFields = {
  title: requiredText("Title", 160),
  description: requiredText("Description", 2000),
};

export const createPhotoSchema = z.object({
  body: z.object({ district: objectId, ...photoFields }),
});

export const updatePhotoSchema = z.object({
  params: idParams,
  body: z.object({
    title: photoFields.title.optional(),
    description: photoFields.description.optional(),
  }),
});

/* Initiatives */

const initiativeFields = {
  title: requiredText("Title", 160),
  tagline: requiredText("Tagline", 240),
  description: requiredText("Description", 10000),
};

export const createInitiativeSchema = z.object({
  body: z.object({ district: objectId, ...initiativeFields }),
});

export const updateInitiativeSchema = z.object({
  params: idParams,
  body: z.object({
    title: initiativeFields.title.optional(),
    tagline: initiativeFields.tagline.optional(),
    description: initiativeFields.description.optional(),
  }),
});

/* Shared */

export const contentIdSchema = z.object({ params: idParams });

export const galleryQuerySchema = z.object({
  query: listQuery({ defaultLimit: 30, maxLimit: 60 }).extend({
    district: z.string().trim().toLowerCase().min(1).max(120).optional(),
  }),
});
