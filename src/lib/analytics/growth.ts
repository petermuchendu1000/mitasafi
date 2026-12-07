export const marketplaceGrowthEndpoint = "/api/analytics/growth";
export const growthCookieName = "mitasafi_growth";
export const growthPreferenceHeader = "X-MitaSafi-Growth";
export const growthEnabledValue = "on";
export const growthSeenCookieName = "mitasafi_growth_seen";
export const growthRecentCookieName = "mitasafi_growth_recent";

export const growthKinds = ["entry", "campaign", "onboarding"] as const;

// Approved values in owned links. An unrecognized tag is reduced to one bucket
// without retaining the original value.
export const growthCampaignTags = {
  rentals_launch: "Rentals launch",
  services_launch: "Services launch",
  provider_recruitment: "Provider recruitment",
  landlord_recruitment: "Landlord recruitment",
  marketplace_newsletter: "Marketplace newsletter",
} as const;

export const growthBuckets = {
  entry: ["first_observed", "returning_browser"],
  campaign: [
    "rentals_launch",
    "services_launch",
    "provider_recruitment",
    "landlord_recruitment",
    "marketplace_newsletter",
    "other_tagged",
  ],
  onboarding: [
    "signup_view",
    "signup_submit",
    "signup_code_sent",
    "signup_google_handoff",
    "signup_account_ready",
    "signup_validation_failed",
    "signup_unavailable",
    "signin_view",
    "signin_submit",
    "signin_code_sent",
    "signin_google_handoff",
    "signin_success",
    "signin_validation_failed",
    "signin_unavailable",
    "provider_type_view",
    "provider_type_submit",
    "provider_type_saved",
    "provider_type_validation_failed",
    "provider_type_unavailable",
  ],
} as const satisfies Record<(typeof growthKinds)[number], readonly string[]>;

export type GrowthKind = (typeof growthKinds)[number];
export type GrowthBucket<Kind extends GrowthKind> =
  (typeof growthBuckets)[Kind][number];

export function isGrowthBucket(kind: GrowthKind, bucket: string) {
  return (growthBuckets[kind] as readonly string[]).includes(bucket);
}

export function growthCookieMatches(
  header: string,
  name: string,
  value: string,
) {
  return header
    .split(";")
    .some((cookie) => cookie.trim() === `${name}=${value}`);
}

export function growthOptedIn(header: string) {
  return growthCookieMatches(header, growthCookieName, growthEnabledValue);
}

export function growthCampaign(
  search: string,
): GrowthBucket<"campaign"> | null {
  if (!search || search.length > 8192) return null;
  const values = new URLSearchParams(search).getAll("utm_campaign");
  const [tag] = values;
  if (!tag || values.length !== 1) return null;
  return Object.hasOwn(growthCampaignTags, tag)
    ? (tag as keyof typeof growthCampaignTags)
    : "other_tagged";
}
