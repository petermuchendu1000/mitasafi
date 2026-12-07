"use client";

import { useSyncExternalStore } from "react";
import {
  analyticsCookieName,
  analyticsOptedOut,
  analyticsOptOutValue,
} from "@/lib/analytics/signals";

const changeEvent = "mitasafi:measurement-preference";

function subscribe(onChange: () => void) {
  window.addEventListener(changeEvent, onChange);
  window.addEventListener("focus", onChange);
  return () => {
    window.removeEventListener(changeEvent, onChange);
    window.removeEventListener("focus", onChange);
  };
}

function readPreference() {
  const privacy = navigator as Navigator & { globalPrivacyControl?: boolean };
  if (privacy.globalPrivacyControl || privacy.doNotTrack === "1")
    return "browser-off";
  return analyticsOptedOut(document.cookie) ? "off" : "on";
}

export function AnalyticsPreference() {
  const preference = useSyncExternalStore(
    subscribe,
    readPreference,
    () => "loading",
  );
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
          checked={preference === "on"}
          onChange={(event) => {
            const age = event.target.checked ? 0 : 31_536_000;
            const secure = location.protocol === "https:" ? "; Secure" : "";
            document.cookie = `${analyticsCookieName}=${analyticsOptOutValue}; Path=/; Max-Age=${age}; SameSite=Lax${secure}`;
            window.dispatchEvent(new Event(changeEvent));
          }}
        />
        Allow anonymous analytics
      </label>
      <p className="text-sm text-gray-600" role="status">
        {preference === "browser-off"
          ? "Your browser has turned off optional analytics."
          : preference === "off"
            ? "Analytics is off in this browser."
            : preference === "on"
              ? "Analytics is on in this browser."
              : "Loading preference…"}
      </p>
    </div>
  );
}
