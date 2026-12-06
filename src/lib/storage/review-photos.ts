/**
 * Allow only photos uploaded to MitaSafi's review storage. Older records and
 * API inputs may contain arbitrary URLs, which should never load on a review.
 */
export function getReviewPhotoUrls(
  photos: unknown,
  reviewerId?: string,
): string[] {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!Array.isArray(photos) || !supabaseUrl) return [];

  let origin: string;
  try {
    origin = new URL(supabaseUrl).origin;
  } catch {
    return [];
  }

  const accepted: string[] = [];
  const prefix = "/storage/v1/object/public/provider-public/review-photos/";
  for (const value of photos) {
    if (typeof value !== "string") continue;
    try {
      const url = new URL(value);
      if (
        url.origin !== origin ||
        url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !url.pathname.startsWith(prefix)
      ) {
        continue;
      }

      const path = url.pathname.slice(prefix.length).split("/");
      if (
        path.length === 2 &&
        /^[0-9a-f-]{36}$/i.test(path[0]) &&
        /^[\w.-]+$/.test(path[1]) &&
        (!reviewerId || path[0] === reviewerId)
      ) {
        accepted.push(url.href);
        if (accepted.length === 5) break;
      }
    } catch {
      // Ignore invalid URLs in older records.
    }
  }

  return accepted;
}
