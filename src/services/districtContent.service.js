import { District } from "../models/District.js";
import { Photo } from "../models/Photo.js";
import { Initiative } from "../models/Initiative.js";
import { serializeImage, idOf } from "../models/shared.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { UPLOAD_FOLDERS } from "../constants/index.js";
import { ApiError } from "../utils/ApiError.js";
import { containsText, pageMeta, skipFor } from "../utils/pagination.js";
import { uniqueSlug } from "../utils/slugify.js";
import { MediaService } from "./media.service.js";
import { districtRef, tenureOf } from "./district.service.js";

const fieldError = (status, field, message) => new ApiError(status, message, [{ field, message }]);
const NEWEST = { createdAt: -1, _id: -1 };
const DISTRICT_FIELDS = "name slug isCurrent";

/*
 * Photos and Initiatives work the same way: each belongs to exactly one
 * district, always has one Cloudinary image, and is listed newest first.
 */
const createService = ({ Model, label, folder, fields, withSlug }) => {
  const notFound = () => new ApiError(HTTP_STATUS.NOT_FOUND, `${label} not found`);

  const serialize = (doc) => {
    const district = doc.district?._id ? districtRef(doc.district) : null;
    return {
      id: idOf(doc),
      district: district ?? { id: String(doc.district), slug: doc.districtSlug },
      districtId: district?.id ?? String(doc.district),
      districtSlug: doc.districtSlug,
      ...(withSlug ? { slug: doc.slug } : {}),
      ...Object.fromEntries(fields.map((key) => [key, doc[key]])),
      image: serializeImage(doc.image),
      createdAt: doc.createdAt,
      updatedAt: doc.updatedAt,
    };
  };

  const page = async (filter, { page: pageNo, limit }) => {
    const [docs, total] = await Promise.all([
      Model.find(filter)
        .sort(NEWEST)
        .skip(skipFor({ page: pageNo, limit }))
        .limit(limit)
        .populate("district", DISTRICT_FIELDS)
        .lean(),
      Model.countDocuments(filter),
    ]);
    return { docs, meta: pageMeta({ page: pageNo, limit }, total) };
  };

  const get = async (id) => {
    const doc = await Model.findById(id).populate("district", DISTRICT_FIELDS).lean();
    if (!doc) throw notFound();
    return doc;
  };

  return {
    serialize,
    get,

    /* One district's items, optionally filtered by title. */
    async listForDistrict(district, { search, page: pageNo, limit }) {
      const filter = { district: district._id };
      if (search) filter.title = containsText(search);
      return page(filter, { page: pageNo, limit });
    },

    async listAll({ districtId, page: pageNo, limit }) {
      return page(districtId ? { district: districtId } : {}, { page: pageNo, limit });
    },

    async create({ district: districtId, ...data }, file) {
      if (!file) {
        throw fieldError(HTTP_STATUS.UNPROCESSABLE_ENTITY, "image", "Choose an image to upload");
      }
      const district = await District.findById(districtId).lean();
      if (!district) {
        throw fieldError(
          HTTP_STATUS.UNPROCESSABLE_ENTITY,
          "district",
          "This district does not exist. Reload the page."
        );
      }

      const image = await MediaService.uploadImage(file, folder);
      let created;
      try {
        const values = { ...data, district: district._id, districtSlug: district.slug, image };
        if (withSlug) {
          values.slug = await uniqueSlug(Model, data.title, {
            fallback: "initiative",
            scope: { district: district._id },
          });
        }
        created = await Model.create(values);
      } catch (error) {
        await MediaService.discardUpload(image);
        throw error;
      }

      // The district may have been deleted while the image was uploading.
      if (!(await District.exists({ _id: district._id }))) {
        await Model.deleteOne({ _id: created._id });
        await MediaService.discard(image.publicId);
        throw fieldError(
          HTTP_STATUS.UNPROCESSABLE_ENTITY,
          "district",
          "This district does not exist. Reload the page."
        );
      }
      return get(created._id);
    },

    /* Changes the text fields that were sent and, with a new file, replaces the image. */
    async update(id, data, file) {
      await get(id);
      const image = file ? await MediaService.uploadImage(file, folder) : undefined;
      const set = Object.fromEntries(
        Object.entries(data).filter(([key, value]) => fields.includes(key) && value !== undefined)
      );
      if (image) set.image = image;

      let before;
      try {
        before = await Model.findOneAndUpdate(
          { _id: id },
          { $set: set },
          { new: false, runValidators: true }
        ).lean();
      } catch (error) {
        await MediaService.discardUpload(image);
        throw error;
      }
      if (!before) {
        await MediaService.discardUpload(image);
        throw notFound();
      }
      if (image && before.image?.publicId) await MediaService.discard(before.image.publicId);
      return get(id);
    },

    async remove(id) {
      const doc = await Model.findOneAndDelete({ _id: id }).lean();
      if (!doc) throw notFound();
      const media = await MediaService.discard(doc.image?.publicId);
      return { doc, media };
    },
  };
};

export const PhotoService = createService({
  Model: Photo,
  label: "Photo",
  folder: UPLOAD_FOLDERS.photo,
  fields: ["title", "description"],
  withSlug: false,
});

export const InitiativeService = {
  ...createService({
    Model: Initiative,
    label: "Initiative",
    folder: UPLOAD_FOLDERS.initiative,
    fields: ["title", "tagline", "description"],
    withSlug: true,
  }),

  async getBySlug(district, slug) {
    const doc = await Initiative.findOne({ district: district._id, slug: String(slug).toLowerCase() })
      .populate("district", DISTRICT_FIELDS)
      .lean();
    if (!doc) throw new ApiError(HTTP_STATUS.NOT_FOUND, "Initiative not found");
    return doc;
  },

  /*
   * The newest initiative of each district (by creation time), at most one per
   * district, in posting order. Districts without initiatives are left out.
   */
  async latestPerDistrict() {
    const rows = await Initiative.aggregate([
      { $sort: { district: 1, createdAt: -1, _id: -1 } },
      { $group: { _id: "$district", doc: { $first: "$$ROOT" } } },
      { $lookup: { from: District.collection.name, localField: "_id", foreignField: "_id", as: "district" } },
      { $unwind: "$district" },
      { $sort: { "district.isCurrent": -1, "district.createdAt": -1, "district._id": -1 } },
    ]);
    return rows.map(({ doc, district }) => ({
      ...InitiativeService.serialize({ ...doc, district }),
      district: { ...districtRef(district), tenure: tenureOf(district) },
    }));
  },
};
