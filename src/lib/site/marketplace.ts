import marketplaceView from "@/lib/locations/views/marketplace.json";
import { createLocationResolver } from "@/lib/locations/resolver";
import type { CanonicalLocation } from "@/lib/locations/resolver";

const locations = marketplaceView.locations as unknown as CanonicalLocation[];
const resolver = createLocationResolver(locations);

// This intentionally includes every provider-enabled canonical area, not just
// the old 52-value subset that made stored coverage unreachable in the UI.
export const marketplaceAreaNames = marketplaceView.areaNames as string[];

function areaKey(area: string) {
  return area.toLowerCase().replace(/[’']/g, "").trim();
}

export function findMarketplaceLocation(area?: string) {
  if (!area) return undefined;

  // Preserve the legacy exact-name choice for ambiguous names, then use the
  // canonical resolver for aliases, slugs, casing, and punctuation variants.
  const key = areaKey(area);
  return locations.find((option) => areaKey(option.name) === key) ?? resolver.resolve(area);
}

export function findMarketplaceArea(area?: string) {
  if (!area) return undefined;
  const key = areaKey(area);
  const legacy = marketplaceAreaNames.find((option) => areaKey(option) === key);
  return legacy ?? resolver.resolve(area)?.name;
}

export function areaLabel(area: string) {
  if (area === "Langata" || area === "Lang’ata") return "Lang’ata";
  return findMarketplaceLocation(area)?.name ?? area;
}
