"use client";

import { useSyncExternalStore } from "react";
import {
  growthCookieName,
  growthEnabledValue,
  growthOptedIn,
  growthRecentCookieName,
  growthSeenCookieName,
} from "@/lib/analytics/growth";
import {
  journeyCookieName,
  journeyEnabledValue,
  journeyOptedIn,
  journeyPreferenceChangedEvent,
} from "@/lib/analytics/journey";
import {
  analyticsCookieName,
  analyticsOptedOut,
  analyticsOptOutValue,
} from "@/lib/analytics/signals";

function subscribe(onChange: () => void) {
  window.addEventListener(journeyPreferenceChangedEvent, onChange);
  window.addEventListener("focus", onChange);
  return () => {
    window.removeEventListener(journeyPreferenceChangedEvent, onChange);
    window.removeEventListener("focus", onChange);
  };
}

function readPreference() {
  const privacy = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (privacy.globalPrivacyControl || privacy.doNotTrack === "1")
    return "browser-off";
  const cookies = document.cookie;
  if (analyticsOptedOut(cookies)) return "off";
  if (journeyOptedIn(cookies))
    return growthOptedIn(cookies) ? "both" : "journeys";
  return growthOptedIn(cookies) ? "growth" : "on";
}

function savePreference(name: string, value: string, age: number) {
  const secure = location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${name}=${value}; Path=/; Max-Age=${age}; SameSite=Lax${secure}`;
}

function clearGrowthPreference() {
  savePreference(growthCookieName, growthEnabledValue, 0);
  savePreference(growthSeenCookieName, "1", 0);
  savePreference(growthRecentCookieName, "1", 0);
}

export function AnalyticsPreference() {
  const preference = useSyncExternalStore(
    subscribe,
    readPreference,
    () => "loading",
  );
  const permitted =
    preference !== "off" &&
    preference !== "browser-off" &&
    preference !== "loading";
  return (
    <div
      id="measurement"
      className="scroll-mt-24 space-y-2 rounded-xl border border-gray-200 bg-white p-4 sm:scroll-mt-28 sm:p-5"
    >
      <h3 className="text-base font-bold text-gray-900">
        Analytics preference
      </h3>
      <p className="text-sm">
        Let MitaSafi count public page visits and actions to improve search and
        browsing. We group these counts by page type, action, hour and general
        device type without linking them to you.
      </p>
      <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold text-gray-900">
        <input
          type="checkbox"
          role="switch"
          className="h-5 w-5 accent-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          disabled={preference === "browser-off" || preference === "loading"}
          checked={permitted}
          onChange={(event) => {
            const enabled = event.target.checked;
            savePreference(
              analyticsCookieName,
              analyticsOptOutValue,
              enabled ? 0 : 31_536_000,
            );
            if (!enabled) {
              savePreference(journeyCookieName, journeyEnabledValue, 0);
              clearGrowthPreference();
            }
            window.dispatchEvent(new Event(journeyPreferenceChangedEvent));
          }}
        />
        Allow anonymous analytics
      </label>
      <p className="text-sm text-gray-600" role="status">
        {preference === "browser-off"
          ? "Your browser has turned off optional analytics."
          : preference === "off"
            ? "Analytics is off in this browser."
            : permitted
              ? "Analytics is on in this browser."
              : "Loading preference…"}
      </p>
      <div className="space-y-1 border-t border-gray-200 pt-3">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold text-gray-900">
          <input
            type="checkbox"
            role="switch"
            className="h-5 w-5 accent-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            disabled={!permitted}
            checked={preference === "journeys" || preference === "both"}
            aria-describedby="journey-analytics-description"
            onChange={(event) => {
              savePreference(
                journeyCookieName,
                journeyEnabledValue,
                event.target.checked ? 31_536_000 : 0,
              );
              window.dispatchEvent(new Event(journeyPreferenceChangedEvent));
            }}
          />
          Allow journey analytics
        </label>
        <p className="text-sm" id="journey-analytics-description">
          Share anonymous counts about which public pages people move between,
          how long they actively use them, how far they scroll, how they arrive,
          and the types of links they use. It also counts whether searches find
          matches, how public pages perform, and whether the browser reports an
          error. This is off by default.
        </p>
      </div>
      <div className="space-y-1 border-t border-gray-200 pt-3">
        <label className="inline-flex min-h-11 cursor-pointer items-center gap-3 text-sm font-semibold text-gray-900">
          <input
            type="checkbox"
            role="switch"
            className="h-5 w-5 accent-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
            disabled={!permitted}
            checked={preference === "growth" || preference === "both"}
            aria-describedby="growth-analytics-description"
            onChange={(event) => {
              if (event.target.checked)
                savePreference(
                  growthCookieName,
                  growthEnabledValue,
                  31_536_000,
                );
              else clearGrowthPreference();
              window.dispatchEvent(new Event(journeyPreferenceChangedEvent));
            }}
          />
          Allow acquisition and onboarding analytics
        </label>
        <p className="text-sm" id="growth-analytics-description">
          Help us understand which campaigns bring visits and where signing in
          or setting up an account gets difficult. This also lets us remember
          for up to 30 days that this browser has visited. This is off by
          default and uses no unique browser ID.
        </p>
      </div>
    </div>
  );
}
