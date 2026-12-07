import type { JourneySurface } from "./journey";

export const marketplaceExperienceEndpoint = "/api/analytics/experience";

export const experienceVitals = ["lcp", "inp", "cls"] as const;
export const experienceErrors = ["script_error", "promise_rejection"] as const;
export const experienceMetrics = [
  ...experienceVitals,
  ...experienceErrors,
] as const;
export const experienceRatings = ["good", "needs_improvement", "poor"] as const;

export type ExperienceVital = (typeof experienceVitals)[number];
export type ExperienceError = (typeof experienceErrors)[number];
export type ExperienceRating = (typeof experienceRatings)[number];
export type ExperienceMetric = (typeof experienceMetrics)[number];
export type ExperienceObservation = {
  surface: JourneySurface;
} & (
  | { metric: ExperienceVital; bucket: ExperienceRating }
  | { metric: ExperienceError; bucket: "observed" }
);

export function isExperienceBucket(metric: ExperienceMetric, bucket: string) {
  if (metric === "script_error" || metric === "promise_rejection")
    return bucket === "observed";
  return (experienceRatings as readonly string[]).includes(bucket);
}
