"use client";

import { useEffect, useRef } from "react";
import { rentalTouchEndpoint, type RentalTouchMetric } from "./rental-touch";
import { sendMeasurement } from "./use-analytics";

type OpenMetric = Extract<
  RentalTouchMetric,
  "listing_view" | "inquiry_form_open" | "application_form_open"
>;

export function trackRentalTouch(listingId: string, metric: RentalTouchMetric) {
  sendMeasurement(rentalTouchEndpoint, { listingId, metric });
}

export function RentalTouchOpen({
  listingId,
  metric,
}: {
  listingId: string;
  metric: OpenMetric;
}) {
  const last = useRef<string | null>(null);

  useEffect(() => {
    const view = `${listingId}/${metric}`;
    if (last.current === view) return;
    last.current = view;
    trackRentalTouch(listingId, metric);
  }, [listingId, metric]);

  return null;
}
