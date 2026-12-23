export {
  getCountyForLocation,
  getLocationById,
  getParentTown,
  getTownBySlug,
  listAreasInTown,
  normalizeLocationName,
  resolveArea,
  resolveCounty,
  resolveLocation,
  resolveProviderSlug,
  resolveTown,
} from "./resolver";
export type {
  AreaLocation,
  CanonicalLocation,
  CountyLocation,
  LocationKind,
  LocationResolution,
  TownLocation,
} from "./types";
