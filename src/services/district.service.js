import { District } from "../models/District.js";
import { Photo } from "../models/Photo.js";
import { Initiative } from "../models/Initiative.js";
import { serializeImage, idOf } from "../models/shared.js";
import { HTTP_STATUS } from "../constants/httpStatusCodes.js";
import { POSTING_STATE, UPLOAD_FOLDERS } from "../constants/index.js";
import { ApiError } from "../utils/ApiError.js";
import { containsText, pageMeta, skipFor } from "../utils/pagination.js";
import { generateSlug } from "../utils/slugify.js";
import { withTransaction } from "../utils/transaction.js";
import { MediaService } from "./media.service.js";

/* The current posting first, then the most recently added. */
export const DISTRICT_ORDER = { isCurrent: -1, createdAt: -1, _id: -1 };

/* Slugs that would clash with fixed API paths (/api/districts/current). */
const RESERVED_SLUGS = new Set(["current", "latest", "new"]);

export const tenureOf = (district) => (district.isCurrent ? "Current" : "Earlier");

/* The posting card and hero fields; every public district response has them. */
export const serializeDistrict = (district, extra = {}) => ({
  id: idOf(district),
  name: district.name,
  slug: district.slug,
  state: district.state || POSTING_STATE,
  tagline: district.tagline || "",
  designation: district.designation,
  description: district.description,
  heroImage: serializeImage(district.heroImage),
  isCurrent: Boolean(district.isCurrent),
  tenure: tenureOf(district),
  createdAt: district.createdAt,
  updatedAt: district.updatedAt,
  ...extra,
});

/* A short reference to a district, embedded in photos and initiatives. */
export const districtRef = (district) =>
  district?._id
    ? { id: idOf(district), slug: district.slug, name: district.name, isCurrent: Boolean(district.isCurrent) }
    : null;

const notFound = () => new ApiError(HTTP_STATUS.NOT_FOUND, "District not found");

const fieldError = (status, field, message) => new ApiError(status, message, [{ field, message }]);

const isDuplicate = (error, key) => error?.code === 11000 && Object.hasOwn(error.keyPattern || {}, key);

/* Refuses a name whose address is unusable or already taken by another district. */
const checkName = async (name, excludeId = null) => {
  const slug = generateSlug(name);
  if (!slug) {
    throw fieldError(HTTP_STATUS.UNPROCESSABLE_ENTITY, "name", "Write the district name in English letters");
  }
  if (RESERVED_SLUGS.has(slug)) {
    throw fieldError(HTTP_STATUS.UNPROCESSABLE_ENTITY, "name", "This name cannot be used for a district");
  }
  const filter = {
    $or: [{ slug }, { name: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") }],
  };
  if (excludeId) filter._id = { $ne: excludeId };
  if (await District.exists(filter)) {
    throw fieldError(HTTP_STATUS.CONFLICT, "name", "A posting for this district already exists");
  }
  return slug;
};

/*
 * Makes `id` the only current posting. Inside a transaction both writes apply
 * together. Without one, the unique "one_current_posting" index still refuses a
 * second current district when two requests race, and the loser tries again.
 */
const makeCurrent = async (id, session) => {
  for (let attempt = 0; ; attempt++) {
    try {
      await District.updateMany(
        { _id: { $ne: id }, isCurrent: true },
        { $set: { isCurrent: false } },
        { session }
      );
      await District.updateOne({ _id: id }, { $set: { isCurrent: true } }, { session });
      return;
    } catch (error) {
      if (session || !isDuplicate(error, "isCurrent") || attempt >= 4) throw error;
    }
  }
};

/* Deletes the photos and initiatives of a district and returns their Cloudinary ids. */
const purgeContent = async (districtId, session) => {
  const [photos, initiatives] = await Promise.all([
    Photo.find({ district: districtId }).session(session).select("image.publicId").lean(),
    Initiative.find({ district: districtId }).session(session).select("image.publicId").lean(),
  ]);
  await Photo.deleteMany({ district: districtId }, { session });
  await Initiative.deleteMany({ district: districtId }, { session });
  return {
    publicIds: [...photos, ...initiatives].map((item) => item.image?.publicId).filter(Boolean),
    photos: photos.length,
    initiatives: initiatives.length,
  };
};

export class DistrictService {
  static async list({ search, page, limit }) {
    const filter = search ? { name: containsText(search) } : {};
    const [docs, total] = await Promise.all([
      District.find(filter).sort(DISTRICT_ORDER).skip(skipFor({ page, limit })).limit(limit).lean(),
      District.countDocuments(filter),
    ]);
    return { docs, meta: pageMeta({ page, limit }, total) };
  }

  static async all() {
    return District.find({}).sort(DISTRICT_ORDER).limit(500).lean();
  }

  static async current() {
    return District.findOne({ isCurrent: true }).lean();
  }

  static async get(id) {
    const district = await District.findById(id).lean();
    if (!district) throw notFound();
    return district;
  }

  static async getBySlug(slug) {
    const district = await District.findOne({ slug: String(slug).toLowerCase() }).lean();
    if (!district) throw notFound();
    return district;
  }

  /* How many photos and initiatives each district has: Map(id -> { photos, initiatives }). */
  static async contentCounts(ids) {
    const count = (Model) =>
      Model.aggregate([
        { $match: { district: { $in: ids } } },
        { $group: { _id: "$district", n: { $sum: 1 } } },
      ]);
    const [photos, initiatives] = await Promise.all([count(Photo), count(Initiative)]);
    const result = new Map(ids.map((id) => [String(id), { photos: 0, initiatives: 0 }]));
    for (const row of photos) result.get(String(row._id)).photos = row.n;
    for (const row of initiatives) result.get(String(row._id)).initiatives = row.n;
    return result;
  }

  static async create({ name, isCurrent, tagline, designation, description }, file) {
    const slug = await checkName(name);
    const heroImage = file ? await MediaService.uploadImage(file, UPLOAD_FOLDERS.district) : null;
    try {
      const created = await withTransaction(async (session) => {
        const [doc] = await District.create(
          [
            {
              name,
              slug,
              state: POSTING_STATE,
              tagline,
              designation,
              description,
              heroImage,
              isCurrent: false,
            },
          ],
          { session }
        );
        if (isCurrent) await makeCurrent(doc._id, session);
        return doc;
      });
      return DistrictService.get(created._id);
    } catch (error) {
      await MediaService.discardUpload(heroImage);
      if (isDuplicate(error, "slug")) {
        throw fieldError(HTTP_STATUS.CONFLICT, "name", "A posting for this district already exists");
      }
      throw error;
    }
  }

  /*
   * The slug never changes, so the district's address stays the same after a
   * rename. Turning "current" off leaves no current posting; nothing else is
   * promoted.
   */
  static async update(id, { name, isCurrent, tagline, designation, description, removeImage }, file) {
    await DistrictService.get(id);
    if (name !== undefined) await checkName(name, id);
    const heroImage = file ? await MediaService.uploadImage(file, UPLOAD_FOLDERS.district) : undefined;

    const set = {};
    if (name !== undefined) set.name = name;
    if (tagline !== undefined) set.tagline = tagline;
    if (designation !== undefined) set.designation = designation;
    if (description !== undefined) set.description = description;
    if (isCurrent === false) set.isCurrent = false;
    if (heroImage) set.heroImage = heroImage;
    else if (removeImage) set.heroImage = null;

    let before;
    try {
      before = await withTransaction(async (session) => {
        const previous = await District.findOneAndUpdate(
          { _id: id },
          { $set: set },
          { new: false, runValidators: true, session }
        ).lean();
        if (previous && isCurrent === true) await makeCurrent(id, session);
        return previous;
      });
    } catch (error) {
      await MediaService.discardUpload(heroImage);
      if (isDuplicate(error, "name") || isDuplicate(error, "slug")) {
        throw fieldError(HTTP_STATUS.CONFLICT, "name", "A posting for this district already exists");
      }
      throw error;
    }
    if (!before) {
      await MediaService.discardUpload(heroImage);
      throw notFound();
    }

    if ("heroImage" in set && before.heroImage?.publicId)
      await MediaService.discard(before.heroImage.publicId);
    return DistrictService.get(id);
  }

  /*
   * Deletes the district with all of its photos and initiatives, then their
   * Cloudinary images. A second sweep after the district is gone catches a
   * photo or initiative added at the same moment (when there is no transaction).
   */
  static async remove(id) {
    const { district, purged } = await withTransaction(async (session) => {
      const content = await purgeContent(id, session);
      const deleted = await District.findOneAndDelete({ _id: id }, { session }).lean();
      return { district: deleted, purged: content };
    });
    if (!district) throw notFound();

    const late = await purgeContent(district._id, null);
    const media = await MediaService.discard(district.heroImage?.publicId, purged.publicIds, late.publicIds);
    return {
      district,
      media,
      removed: { photos: purged.photos + late.photos, initiatives: purged.initiatives + late.initiatives },
    };
  }
}
