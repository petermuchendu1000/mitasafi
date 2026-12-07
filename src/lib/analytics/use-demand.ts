"use client";

import { useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";
import { marketplaceDemandEndpoint, type DemandObservation } from "./demand";
import {
  journeyEnabledValue,
  journeyOptedIn,
  journeyPreferenceHeader,
} from "./journey";
import { sendMeasurement } from "./use-analytics";

const selectionKeys = {
  rentals: [
    "q",
    "location",
    "area",
    "type",
    "bedrooms",
    "beds",
    "price",
    "minPrice",
    "maxPrice",
    "verified",
    "available",
  ],
  services: [
    "q",
    "location",
    "area",
    "category",
    "subcategory",
    "service",
    "price",
    "priceMin",
    "priceMax",
    "rating",
    "verified",
    "available",
    "instant",
  ],
} as const;

export function DemandResultSignal({
  observation,
}: {
  observation: DemandObservation;
}) {
  const search = useSearchParams();
  const lastSelection = useRef<string | null>(null);

  useEffect(() => {
    try {
      if (!journeyOptedIn(document.cookie)) {
        lastSelection.current = null;
        return;
      }

      const { market, area, category, budget, outcome } = observation;
      // Keep the deduplication key local to the mounted results. It does not
      // enter the server-rendered observation, fetch headers, or request body.
      const key = JSON.stringify([
        market,
        ...selectionKeys[market].map((name) =>
          search.getAll(name).map((value) => value.trim()),
        ),
      ]);
      if (lastSelection.current === key) return;
      lastSelection.current = key;
      sendMeasurement(
        marketplaceDemandEndpoint,
        { market, area, category, budget, outcome },
        {
          [journeyPreferenceHeader]: journeyEnabledValue,
        },
      );
    } catch {
      // Cookie access can be disabled by the browser.
    }
  }, [observation, search]);

  return null;
}
