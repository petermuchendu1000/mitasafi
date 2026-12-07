"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import type { Metric } from "web-vitals";
import {
  marketplaceExperienceEndpoint,
  type ExperienceError,
  type ExperienceObservation,
  type ExperienceVital,
} from "./experience";
import {
  journeyEnabledValue,
  journeyPreferenceChangedEvent,
  journeyPreferenceHeader,
} from "./journey";
import { journeyMeasurementAllowed, journeySurface } from "./journey-browser";
import { sendMeasurement } from "./use-analytics";

function atInitialNavigation(path: string, search: string) {
  const navigation = performance.getEntriesByType?.("navigation")[0];
  if (!navigation?.name) return true;
  try {
    const initial = new URL(navigation.name);
    // Hydration can finish after a client-side navigation has already begun.
    return (
      initial.origin === location.origin &&
      initial.pathname === path &&
      initial.search === search
    );
  } catch {
    return false;
  }
}

function createExperienceTracker() {
  const initialPath = location.pathname;
  const initialSurface = journeySurface(initialPath);
  const initialSearch =
    initialSurface && journeyMeasurementAllowed() ? location.search : null;
  const reported = new Set<string>();
  let listening = false;
  let observingVitals = false;
  let eligible =
    initialSearch !== null && atInitialNavigation(initialPath, initialSearch);

  function measure(observation: ExperienceObservation) {
    if (!listening || !journeyMeasurementAllowed()) return;
    const key = `${observation.surface}/${observation.metric}`;
    if (reported.has(key)) return;
    reported.add(key);
    sendMeasurement(marketplaceExperienceEndpoint, observation, {
      [journeyPreferenceHeader]: journeyEnabledValue,
    });
  }

  function checkInitialDocument() {
    if (
      eligible &&
      (location.pathname !== initialPath ||
        location.search !== initialSearch ||
        !journeyMeasurementAllowed())
    )
      eligible = false;
    return eligible;
  }

  function onVital(
    metric: ExperienceVital,
    result: Pick<Metric, "rating" | "navigationType">,
  ) {
    if (
      !initialSurface ||
      !checkInitialDocument() ||
      result.navigationType === "back-forward-cache" ||
      result.navigationType === "soft-navigation"
    )
      return;
    const bucket =
      result.rating === "needs-improvement"
        ? "needs_improvement"
        : result.rating;
    measure({ surface: initialSurface, metric, bucket });
  }

  function observeError(metric: ExperienceError) {
    const surface = journeySurface(location.pathname);
    if (surface) measure({ surface, metric, bucket: "observed" });
  }

  function onError(event: Event) {
    if (event instanceof ErrorEvent) observeError("script_error");
  }

  function onRejection() {
    observeError("promise_rejection");
  }

  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) eligible = false;
  }

  function subscribe() {
    listening = true;
    const events = new AbortController();
    const options = { signal: events.signal };
    window.addEventListener("error", onError, options);
    window.addEventListener("unhandledrejection", onRejection, options);
    window.addEventListener("popstate", checkInitialDocument, options);
    window.addEventListener("pageshow", onPageShow, options);
    window.addEventListener(
      journeyPreferenceChangedEvent,
      checkInitialDocument,
      options,
    );

    // Buffered Web Vitals entries cover initial loads. The library stays out
    // of the initial bundle and is loaded only for eligible, opted-in pages.
    if (checkInitialDocument() && typeof PerformanceObserver !== "undefined") {
      void import("web-vitals")
        .then(({ onLCP, onINP, onCLS }) => {
          if (
            events.signal.aborted ||
            !checkInitialDocument() ||
            observingVitals
          )
            return;
          observingVitals = true;
          onLCP((result) => onVital("lcp", result));
          onINP((result) => onVital("inp", result));
          onCLS((result) => onVital("cls", result));
        })
        .catch(() => {
          // Unsupported or unavailable measurement never interrupts the page.
        });
    }
    return () => {
      listening = false;
      events.abort();
    };
  }

  return { subscribe, checkInitialDocument };
}

export function ExperienceTracker() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tracker = useRef<ReturnType<typeof createExperienceTracker> | null>(
    null,
  );

  useEffect(() => {
    tracker.current ??= createExperienceTracker();
    return tracker.current.subscribe();
  }, []);

  useEffect(() => {
    tracker.current?.checkInitialDocument();
  }, [pathname, searchParams]);

  return null;
}
