import type { ListingIntent } from "@/lib/listings/intent";
import {
  parseHomeJourneySearchParams,
  type HomeJourneyCriteria,
} from "./criteria";

export type HomeJourneyRoute = "rent" | "buy";

export function homeJourneyRouteIntent(route: HomeJourneyRoute): ListingIntent {
  return route === "buy" ? "sale" : "rent";
}

export function homeJourneyQuery(
  params: Record<string, string | string[] | undefined>,
): URLSearchParams {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (typeof value === "string") {
      if (value) query.append(key, value);
    } else if (Array.isArray(value)) {
      for (const item of value) {
        if (item) query.append(key, item);
      }
    }
  }
  return query;
}

export function legacyHomeJourneyRedirect(
  params: URLSearchParams,
): string | null {
  const intent = params.get("intent");
  if (intent !== "rent" && intent !== "sale") return null;
  const route = intent === "sale" ? "buy" : "rent";
  const query = params.toString();
  return `/find-my-home/${route}${query ? `?${query}` : ""}`;
}

export function parseHomeJourneyRouteParams(
  params: URLSearchParams,
  route: HomeJourneyRoute,
): HomeJourneyCriteria | undefined {
  const intent = homeJourneyRouteIntent(route);
  const routed = new URLSearchParams(params);
  routed.set("intent", intent);
  const parsed = parseHomeJourneySearchParams(routed);
  if (!parsed.success) return undefined;
  return {
    ...parsed.data,
    intent,
    availableNow: route === "rent" ? parsed.data.availableNow : false,
  };
}
