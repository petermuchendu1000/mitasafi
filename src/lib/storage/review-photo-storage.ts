import "server-only";

import {
  publicReviewPhotoBucket,
  reviewPhotoBucket,
  type ReviewPhotoReference,
} from "@/lib/storage/review-photos";
import { createAdminClient } from "@/lib/supabase/admin";

function objectNotFound(error: Error): boolean {
  const storageError = error as Error & {
    status?: number;
    statusCode?: string;
    originalError?: unknown;
  };
  // download() can wrap the raw HTTP Response. Metadata and move failures
  // normally carry their status directly on the StorageApiError.
  const original = storageError.originalError;
  const responseStatus =
    original && typeof original === "object" && "status" in original
      ? original.status
      : undefined;
  return (
    storageError.status === 404 ||
    responseStatus === 404 ||
    ["404", "NoSuchKey", "ObjectNotFound"].includes(
      storageError.statusCode ?? "",
    )
  );
}

export async function downloadReviewPhoto(
  reference: ReviewPhotoReference,
): Promise<Blob | null> {
  const { storage } = createAdminClient();
  const archived = await storage
    .from(reviewPhotoBucket)
    .download(reference.path);
  if (!archived.error) return archived.data;
  if (!objectNotFound(archived.error)) throw archived.error;
  if (!reference.legacyPublic) return null;

  const original = await storage
    .from(publicReviewPhotoBucket)
    .download(reference.path);
  if (!original.error) return original.data;
  if (objectNotFound(original.error)) return null;
  throw original.error;
}

/**
 * Relocate legacy originals before hiding the review. App links can read the
 * same reference from either bucket, so a partial move and retry do not lose
 * evidence or break photos on a review that is still visible.
 */
export async function archivePublicReviewPhotos(
  references: ReviewPhotoReference[],
): Promise<void> {
  const paths = [
    ...new Set(
      references
        .filter((reference) => reference.legacyPublic)
        .map(({ path }) => path),
    ),
  ];
  if (!paths.length) return;

  const original = createAdminClient().storage.from(publicReviewPhotoBucket);
  await Promise.all(
    paths.map(async (path) => {
      const moved = await original.move(path, path, {
        destinationBucket: reviewPhotoBucket,
      });
      if (!moved.error) return;

      // A prior attempt may have moved the photo before its decision finished.
      // Require positive confirmation that the old public key is now absent.
      const existing = await original.info(path);
      if (existing.error && objectNotFound(existing.error)) return;
      throw moved.error;
    }),
  );
}
