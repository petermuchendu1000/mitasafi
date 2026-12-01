import type { DesiredResolution, DisputeType } from "@/types/bookings";

export const DISPUTE_REASONS: Record<DisputeType, string> = {
  quality: "Quality of work",
  pricing: "Price or charge",
  damage: "Damage to property",
  safety: "Safety concern",
  no_show: "Provider didn’t show up",
  cancellation: "Provider cancelled",
};

export const DISPUTE_RESOLUTIONS: Record<DesiredResolution, string> = {
  full_refund: "A full refund",
  partial_refund: "A partial refund",
  redo_service: "Redo the work",
  provider_apology: "An acknowledgment or apology",
  other: "Something else",
};

export const DISPUTE_DESCRIPTION_MIN = 20;
export const DISPUTE_DESCRIPTION_MAX = 2000;
export const DISPUTE_PHOTO_LIMIT = 10;
export const DISPUTE_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
export const DISPUTE_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
