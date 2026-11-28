import { DistrictService, serializeDistrict, tenureOf } from "../services/district.service.js";
import { InitiativeService, PhotoService } from "../services/districtContent.service.js";
import { ApiResponse } from "../utils/ApiResponse.js";
import { asyncHandler } from "../utils/asyncHandler.js";

const withCounts = async (districts) => {
  const counts = await DistrictService.contentCounts(districts.map((d) => d._id));
  return districts.map((d) => serializeDistrict(d, { counts: counts.get(String(d._id)) }));
};

/*
 * The district page: hero fields, the Overview built from them and the page's
 * sections. Every district has all three sections, even before any initiative
 * or photo exists; `counts` (0 = empty) tells the page when to show an empty state.
 */
const pageOf = async (district) => {
  const [counts] = (await DistrictService.contentCounts([district._id])).values();
  return serializeDistrict(district, {
    overview: {
      districtName: district.name,
      state: district.state,
      designation: district.designation,
      tagline: district.tagline || "",
      description: district.description,
      tenure: tenureOf(district),
    },
    counts,
    sections: ["overview", "initiatives", "photos"],
  });
};

export class DistrictController {
  /* ---------- Admin ---------- */

  static adminList = asyncHandler(async (req, res) => {
    const { docs, meta } = await DistrictService.list(req.validatedQuery);
    return ApiResponse.paginated(res, "Postings fetched", { items: await withCounts(docs), meta });
  });

  static adminGet = asyncHandler(async (req, res) => {
    const [district] = await withCounts([await DistrictService.get(req.validatedParams.id)]);
    return ApiResponse.success(res, "Posting fetched", district);
  });

  static create = asyncHandler(async (req, res) => {
    const [district] = await withCounts([await DistrictService.create(req.body, req.file)]);
    return ApiResponse.created(res, "Posting created", district);
  });

  static update = asyncHandler(async (req, res) => {
    const [district] = await withCounts([
      await DistrictService.update(req.validatedParams.id, req.body, req.file),
    ]);
    return ApiResponse.success(res, "Posting updated", district);
  });

  static remove = asyncHandler(async (req, res) => {
    const { district, removed, media } = await DistrictService.remove(req.validatedParams.id);
    return ApiResponse.deleted(res, "Posting deleted", district._id, { slug: district.slug, removed, media });
  });

  /* ---------- Public ---------- */

  static publicList = asyncHandler(async (req, res) =>
    ApiResponse.success(res, "Postings fetched", await withCounts(await DistrictService.all()))
  );

  static current = asyncHandler(async (req, res) => {
    const district = await DistrictService.current();
    return ApiResponse.success(
      res,
      district ? "Current posting" : "No current posting",
      district ? await pageOf(district) : null
    );
  });

  static page = asyncHandler(async (req, res) =>
    ApiResponse.success(
      res,
      "Posting fetched",
      await pageOf(await DistrictService.getBySlug(req.validatedParams.slug))
    )
  );

  static photos = asyncHandler(async (req, res) => {
    const district = await DistrictService.getBySlug(req.validatedParams.slug);
    const { docs, meta } = await PhotoService.listForDistrict(district, req.validatedQuery);
    return ApiResponse.paginated(res, "Photos fetched", { items: docs.map(PhotoService.serialize), meta });
  });

  static initiatives = asyncHandler(async (req, res) => {
    const district = await DistrictService.getBySlug(req.validatedParams.slug);
    const { docs, meta } = await InitiativeService.listForDistrict(district, req.validatedQuery);
    return ApiResponse.paginated(res, "Initiatives fetched", {
      items: docs.map(InitiativeService.serialize),
      meta,
    });
  });

  static initiative = asyncHandler(async (req, res) => {
    const district = await DistrictService.getBySlug(req.validatedParams.slug);
    const initiative = await InitiativeService.getBySlug(district, req.validatedParams.initiativeSlug);
    return ApiResponse.success(res, "Initiative fetched", InitiativeService.serialize(initiative));
  });
}
