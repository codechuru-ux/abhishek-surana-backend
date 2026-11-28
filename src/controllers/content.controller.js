import { DistrictService } from "../services/district.service.js";
import { InitiativeService, PhotoService } from "../services/districtContent.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

/* Admin CRUD for Photos and Initiatives: identical apart from the service and wording. */
const adminController = (service, singular, plural) => ({
  /* Always one district at a time (?district=<id>). */
  list: asyncHandler(async (req, res) => {
    const { district: districtId, ...query } = req.validatedQuery;
    const district = await DistrictService.get(districtId);
    const { docs, meta } = await service.listForDistrict(district, query);
    return ApiResponse.paginated(res, `${plural} fetched`, { items: docs.map(service.serialize), meta });
  }),

  get: asyncHandler(async (req, res) =>
    ApiResponse.success(
      res,
      `${singular} fetched`,
      service.serialize(await service.get(req.validatedParams.id))
    )
  ),

  create: asyncHandler(async (req, res) =>
    ApiResponse.created(res, `${singular} added`, service.serialize(await service.create(req.body, req.file)))
  ),

  update: asyncHandler(async (req, res) =>
    ApiResponse.success(
      res,
      `${singular} updated`,
      service.serialize(await service.update(req.validatedParams.id, req.body, req.file))
    )
  ),

  remove: asyncHandler(async (req, res) => {
    const { doc, media } = await service.remove(req.validatedParams.id);
    return ApiResponse.deleted(res, `${singular} deleted`, doc._id, {
      districtId: String(doc.district),
      media,
    });
  }),
});

export const PhotoController = {
  ...adminController(PhotoService, "Photo", "Photos"),

  /* The Gallery: every photo, newest first, or one district's with ?district=<slug>. */
  gallery: asyncHandler(async (req, res) => {
    const { district: slug, ...query } = req.validatedQuery;
    const district = slug ? await DistrictService.getBySlug(slug) : null;
    const { docs, meta } = await PhotoService.listAll({ districtId: district?._id, ...query });
    return ApiResponse.paginated(res, "Photos fetched", { items: docs.map(PhotoService.serialize), meta });
  }),
};

export const InitiativeController = {
  ...adminController(InitiativeService, "Initiative", "Initiatives"),

  latest: asyncHandler(async (req, res) =>
    ApiResponse.success(res, "Latest initiative of each posting", await InitiativeService.latestPerDistrict())
  ),
};
