import { z } from "zod";

export const reviewPhotoBucket = "review-photos";
export const publicReviewPhotoBucket = "provider-public";

const storedPath = /^review-photos\/([0-9a-f-]{36})\/[\w.-]+$/i;
const legacyPrefix = `/storage/v1/object/public/${publicReviewPhotoBucket}/`;

export const reviewEvidenceSchema = z.object({
  rating: z.enum(["1", "2", "3", "4", "5"]),
  title: z.string().nullable(),
  review_text: z.string().nullable(),
  review_photos: z.unknown(),
  provider_response: z.string().nullable(),
});

export type ReviewPhotoReference = { path: string; legacyPublic: boolean };

function parseReference(value: string): ReviewPhotoReference | null {
  if (storedPath.test(value)) return { path: value, legacyPublic: false };

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) return null;

  try {
    const url = new URL(value);
    if (
      url.origin !== new URL(supabaseUrl).origin ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !url.pathname.startsWith(legacyPrefix)
    ) {
      return null;
    }

    return {
      path: url.pathname.slice(legacyPrefix.length),
      legacyPublic: true,
    };
  } catch {
    return null;
  }
}

/** Use only MitaSafi's review uploads from the reviewer's storage folder. */
export function getReviewPhotoReferences(
  photos: unknown,
  reviewerId: string,
): ReviewPhotoReference[] {
  if (!Array.isArray(photos)) return [];

  const references: ReviewPhotoReference[] = [];
  for (const value of photos) {
    if (typeof value !== "string") continue;
    const reference = parseReference(value);
    const owner = reference ? storedPath.exec(reference.path)?.[1] : undefined;
    if (reference && owner === reviewerId) {
      references.push(reference);
      if (references.length === 5) break;
    }
  }

  return references;
}

export function getReviewPhotoLinks(
  reviewId: string,
  photos: unknown,
  reviewerId: string,
  reportId?: string,
): string[] {
  const base = `/api/services/review-photos/${reviewId}`;
  const search = reportId ? `?report=${encodeURIComponent(reportId)}` : "";
  return getReviewPhotoReferences(photos, reviewerId).map(
    (_, index) => `${base}/${index}${search}`,
  );
}
