export const rentalTouchEndpoint = "/api/analytics/rental-touch";

export const rentalTouchMetrics = [
  "listing_view",
  "save_intent",
  "share_intent",
  "inquiry_form_open",
  "application_form_open",
] as const;

export type RentalTouchMetric = (typeof rentalTouchMetrics)[number];
