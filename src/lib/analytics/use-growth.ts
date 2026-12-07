"use client";

import { useEffect, useRef } from "react";
import {
  growthCampaign,
  growthCookieMatches,
  growthEnabledValue,
  growthOptedIn,
  growthPreferenceHeader,
  growthRecentCookieName,
  growthSeenCookieName,
  isGrowthBucket,
  marketplaceGrowthEndpoint,
  type GrowthBucket,
  type GrowthKind,
} from "./growth";
import { journeySurface } from "./journey-browser";
import { analyticsOptedOut } from "./signals";
import { sendMeasurement } from "./use-analytics";

function readGrowthPreferences(): string | null {
  if (typeof document === "undefined") return null;
  const privacy = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (privacy.globalPrivacyControl || privacy.doNotTrack === "1") return null;
  try {
    const cookies = document.cookie;
    return growthOptedIn(cookies) && !analyticsOptedOut(cookies)
      ? cookies
      : null;
  } catch {
    return null;
  }
}

export function trackGrowth<Kind extends GrowthKind>(
  kind: Kind,
  bucket: GrowthBucket<Kind>,
) {
  if (!isGrowthBucket(kind, bucket) || readGrowthPreferences() === null) return;
  sendMeasurement(
    marketplaceGrowthEndpoint,
    { kind, bucket },
    {
      [growthPreferenceHeader]: growthEnabledValue,
    },
  );
}

function eligibleArrival() {
  if (!journeySurface(location.pathname)) return false;
  const navigation = performance.getEntriesByType?.("navigation")[0] as
    | PerformanceNavigationTiming
    | undefined;
  try {
    if (navigation) {
      const initial = new URL(navigation.name);
      if (
        navigation.type !== "navigate" ||
        initial.pathname !== location.pathname ||
        initial.search !== location.search
      )
        return false;
    }
    return (
      !document.referrer ||
      new URL(document.referrer).origin !== location.origin
    );
  } catch {
    return false;
  }
}

function saveEntryMarker(name: string, seconds: number) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=1; Path=/; Max-Age=${seconds}; SameSite=Lax${secure}`;
}

export function GrowthTracker() {
  const checked = useRef(false);
  useEffect(() => {
    if (checked.current) return;
    checked.current = true;
    const cookies = readGrowthPreferences();
    if (cookies === null || !eligibleArrival()) return;
    const campaign = growthCampaign(location.search);
    if (campaign) trackGrowth("campaign", campaign);
    if (growthCookieMatches(cookies, growthRecentCookieName, "1")) return;

    const returning = growthCookieMatches(cookies, growthSeenCookieName, "1");
    try {
      saveEntryMarker(growthSeenCookieName, 30 * 24 * 60 * 60);
      saveEntryMarker(growthRecentCookieName, 30 * 60);
    } catch {
      return;
    }
    // Some browser modes silently discard writes. Exclude those visits from a
    // repeat metric whose denominator relies on observable cookies.
    const current = readGrowthPreferences();
    if (
      current === null ||
      !growthCookieMatches(current, growthRecentCookieName, "1") ||
      !growthCookieMatches(current, growthSeenCookieName, "1")
    )
      return;
    trackGrowth("entry", returning ? "returning_browser" : "first_observed");
  }, []);
  return null;
}
