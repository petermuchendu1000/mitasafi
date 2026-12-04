import type { BookingStatus } from "@/types/bookings";

export const CHAT_MEDIA_BUCKET = "booking-chat";
export const CHAT_TEXT_LIMIT = 5000;
export const CHAT_MEDIA_ACCEPT =
  "image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm,video/quicktime";

const supportedMedia = new Set(CHAT_MEDIA_ACCEPT.split(","));
const megabyte = 1024 * 1024;
export const CHAT_VIDEO_LIMIT = 25 * megabyte;
const imageLimit = 8 * megabyte;

/**
 * The statuses in which the two parties can still write to each other.
 *
 * `disputed` and `resolved` are in this set deliberately. They used to be
 * missing, so raising a dispute closed the conversation at the one moment the
 * customer and the provider most need to explain themselves to each other, and
 * the thread stayed shut after the dispute was settled. The booking status
 * trigger already carries the mirror of this reasoning, where resolved ->
 * disputed was carved out because paying removed the customer's ability to
 * raise a dispute exactly when they had most reason to.
 *
 * What stays closed is a booking that never started or will not continue:
 * draft, both cancellations, both no-shows, needs_reassignment and abandoned.
 * A thread is readable in every status; this set governs writing only.
 */
const openStatuses = new Set<BookingStatus>([
  "submitted",
  "provider_viewed",
  "quote_pending",
  "quote_sent",
  "quote_accepted",
  "quote_rejected",
  "confirmed",
  "scheduled",
  "in_progress",
  "partially_completed",
  "requires_followup",
  "rework_required",
  "completed",
  "customer_confirmed",
  "payment_pending",
  "payment_failed",
  "disputed",
  "resolved",
]);

export function canSendBookingMessage(status: BookingStatus) {
  return openStatuses.has(status);
}

export function chatMediaError(file: Pick<File, "size" | "type">) {
  if (!supportedMedia.has(file.type))
    return "Choose a JPG, PNG, GIF, WebP, MP4, WebM or MOV file.";
  if (!file.size) return "This file is empty. Choose another one.";
  const video = file.type.startsWith("video/");
  if (file.size > (video ? CHAT_VIDEO_LIMIT : imageLimit)) {
    return video ? "Choose a video under 25 MB." : "Choose a photo under 8 MB.";
  }
  return null;
}

export function chatMediaLabel(mime: string | null | undefined) {
  return mime?.startsWith("video/") ? "Video" : "Photo";
}
