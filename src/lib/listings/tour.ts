/**
 * Shared facts about a listing's video tour.
 *
 * These live here rather than in the landlord wizard because both sides need
 * them: the wizard to record and upload, and the public listing page to build
 * a playback URL. The limits are not this file's opinion; they are what the
 * database and the bucket enforce (supabase/migrations/20261209010000), and a
 * copy that drifts from them would only produce a client-side error message
 * that disagrees with the server's.
 */

export const TOUR_BUCKET = "listing-tours";

/** The trigger on public.listings refuses a declared duration outside this band. */
export const TOUR_MIN_SECONDS = 20;
export const TOUR_MAX_SECONDS = 90;

/**
 * The bucket's file_size_limit, which equals the project-wide storage ceiling
 * measured on 2026-12-08. A bucket cannot exceed the project limit, so this is
 * not a number anyone chose for comfort.
 */
export const TOUR_MAX_BYTES = 52_428_800;

/** The bucket's allowed_mime_types. */
export const TOUR_MIME_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
] as const;

/**
 * Public URL for a stored tour. The bucket is public, so there is nothing to
 * sign; Supabase Storage answers Range requests on these, so a browser can seek
 * without pulling the whole file.
 */
export function tourPublicUrl(path: string): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  return `${base}/storage/v1/object/public/${TOUR_BUCKET}/${path}`;
}

export function formatTourSize(bytes: number): string {
  return `${(bytes / 1_048_576).toFixed(1)} MB`;
}
