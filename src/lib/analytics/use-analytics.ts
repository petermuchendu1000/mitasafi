"use client";

import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import {
  analyticsOptedOut,
  isMarketplaceSignalPair,
  marketplaceSignalsEndpoint,
  marketplaceSurface,
  type MarketplaceSignalEvent,
  type MarketplaceSignalSurface,
} from "./signals";

export function trackMarketplaceSignal(
  surface: MarketplaceSignalSurface,
  event: MarketplaceSignalEvent,
) {
  if (!isMarketplaceSignalPair(surface, event)) return;
  sendMeasurement(marketplaceSignalsEndpoint, { surface, event });
}

export function sendMeasurement(
  endpoint: string,
  payload: Record<string, string | number>,
  headers?: Record<string, string>,
) {
  if (typeof window === "undefined") return;

  try {
    const browser = navigator as Navigator & { globalPrivacyControl?: boolean };
    if (
      browser.globalPrivacyControl ||
      browser.doNotTrack === "1" ||
      analyticsOptedOut(document.cookie)
    )
      return;

    void fetch(endpoint, {
      method: "POST",
      mode: "same-origin",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      cache: "no-store",
      headers: { ...headers, "Content-Type": "application/json" },
      keepalive: true,
      body: JSON.stringify(payload),
    }).catch(() => {});
  } catch {
    // Measurement is optional even in browsers that disable cookie access.
  }
}

export function PageViewTracker() {
  const pathname = usePathname();
  const previous = useRef<string | null>(null);

  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;

    const surface = marketplaceSurface(pathname);
    if (!surface) return;

    trackMarketplaceSignal(surface, "page_view");
  }, [pathname]);

  useEffect(() => {
    function handleNavigation(event: MouseEvent) {
      if (!(event.target instanceof Element)) return;
      const target = event.target.closest(
        "a[href], button, input, select, textarea, summary",
      );
      if (
        !(target instanceof HTMLAnchorElement) ||
        target.origin !== location.origin
      )
        return;

      const surface = marketplaceSurface(location.pathname);
      if (!surface) return;
      if (target.dataset.marketplaceFilter === "true")
        trackMarketplaceSignal(surface, "filter_use");
      const destination = marketplaceSurface(target.pathname);
      if (destination === "provider_detail")
        trackMarketplaceSignal(surface, "provider_open");
      if (destination === "rental_detail")
        trackMarketplaceSignal(surface, "listing_open");
    }

    document.addEventListener("click", handleNavigation, true);
    return () => document.removeEventListener("click", handleNavigation, true);
  }, []);

  return null;
}

export function RequestOpenSignal() {
  const measured = useRef(false);

  useEffect(() => {
    if (measured.current) return;
    measured.current = true;
    trackMarketplaceSignal("service_request", "request_open");
  }, []);

  return null;
}

export function SearchResultSignal({
  surface,
  found,
}: {
  surface: "service_browse" | "rentals";
  found: boolean;
}) {
  const search = useSearchParams();
  const lastView = useRef<string | null>(null);

  useEffect(() => {
    // The query is used only to distinguish navigations in this view. The
    // request contains only the surface and the presence of results.
    const view = search.toString();
    if (lastView.current === view) return;
    lastView.current = view;
    trackMarketplaceSignal(surface, found ? "search_results" : "search_empty");
  }, [found, search, surface]);

  return null;
}
