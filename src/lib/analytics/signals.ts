export const analyticsCookieName = "mitasafi_analytics";
export const analyticsOptOutValue = "off";
export const marketplaceSignalsEndpoint = "/api/analytics/signals";

export const marketplaceSignalSurfaces = [
  "home",
  "services",
  "service_browse",
  "provider_detail",
  "service_request",
  "rentals",
  "rental_detail",
] as const;

export const marketplaceSignalEvents = [
  "page_view",
  "search_results",
  "search_empty",
  "filter_use",
  "provider_open",
  "listing_open",
  "compare_open",
  "request_open",
  "inquiry_open",
] as const;

export type MarketplaceSignalSurface =
  (typeof marketplaceSignalSurfaces)[number];
export type MarketplaceSignalEvent = (typeof marketplaceSignalEvents)[number];

const browseEvents = [
  "page_view",
  "search_results",
  "search_empty",
  "filter_use",
] as const;
const signalsBySurface = {
  home: ["page_view", "listing_open"],
  services: ["page_view", "provider_open"],
  service_browse: [...browseEvents, "provider_open", "compare_open"],
  provider_detail: ["page_view"],
  service_request: ["page_view", "request_open"],
  rentals: [...browseEvents, "listing_open"],
  rental_detail: ["page_view", "inquiry_open"],
} satisfies Record<MarketplaceSignalSurface, readonly MarketplaceSignalEvent[]>;

export function isMarketplaceSignalPair(
  surface: unknown,
  event: unknown,
): boolean {
  return (
    typeof surface === "string" &&
    typeof event === "string" &&
    Object.hasOwn(signalsBySurface, surface) &&
    (
      signalsBySurface[surface as MarketplaceSignalSurface] as readonly string[]
    ).includes(event)
  );
}

export function analyticsOptedOut(cookieHeader: string | null | undefined) {
  return (
    cookieHeader
      ?.split(";")
      .some(
        (cookie) =>
          cookie.trim() === `${analyticsCookieName}=${analyticsOptOutValue}`,
      ) ?? false
  );
}

export function marketplaceSurface(
  pathname: string,
): MarketplaceSignalSurface | null {
  if (pathname === "/") return "home";
  if (pathname === "/services") return "services";
  if (pathname === "/services/browse" || pathname === "/service-providers")
    return "service_browse";
  if (pathname === "/properties") return "rentals";
  if (/^\/services\/provider\/[^/]+\/request$/.test(pathname))
    return "service_request";
  if (/^\/services\/provider\/[^/]+(?:\/service\/[^/]+)?$/.test(pathname))
    return "provider_detail";
  if (/^\/(?:listings|properties)\/[^/]+$/.test(pathname))
    return "rental_detail";
  return null;
}
