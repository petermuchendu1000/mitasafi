import { marketplaceSignalSurfaces } from "./signals";

export const marketplaceJourneyEndpoint = "/api/analytics/journey";
export const journeyCookieName = "mitasafi_journey";
export const journeyPreferenceChangedEvent = "mitasafi:measurement-preference";
export const journeyPreferenceHeader = "X-MitaSafi-Journey";
export const journeyEnabledValue = "on";

export const journeySurfaces = [
  ...marketplaceSignalSurfaces,
  "local_search",
  "landlords",
  "tenant_guide",
  "sign_in",
  "sign_up",
] as const;

export const journeyKinds = [
  "page",
  "entry",
  "transition",
  "active",
  "scroll",
  "outbound",
] as const;

export const journeyExperiences = ["browser", "installed_web"] as const;

export const journeyBuckets = {
  page: journeyExperiences,
  entry: [
    "direct",
    "search",
    "social",
    "email",
    "paid_search",
    "paid_social",
    "referral",
  ],
  transition: journeySurfaces,
  active: journeyExperiences,
  scroll: ["25", "50", "75", "90"],
  outbound: ["call", "email", "maps", "social", "other"],
} as const satisfies Record<(typeof journeyKinds)[number], readonly string[]>;

export type JourneyKind = (typeof journeyKinds)[number];
export type JourneySurface = (typeof journeySurfaces)[number];
export type JourneyObservation = {
  [Kind in JourneyKind]: {
    surface: JourneySurface;
    kind: Kind;
    bucket: (typeof journeyBuckets)[Kind][number];
    value: number;
  };
}[JourneyKind];

export const journeyActiveMaxSeconds = 30;

export function isJourneyBucket(kind: JourneyKind, bucket: string) {
  return (journeyBuckets[kind] as readonly string[]).includes(bucket);
}

export function journeyOptedIn(cookieHeader: string | null | undefined) {
  return (
    cookieHeader
      ?.split(";")
      .some(
        (cookie) =>
          cookie.trim() === `${journeyCookieName}=${journeyEnabledValue}`,
      ) ?? false
  );
}
