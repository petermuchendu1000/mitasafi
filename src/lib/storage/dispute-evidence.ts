import { sanitizeUUID } from "@/lib/security/sanitize";
import { createSignedUrls } from "@/lib/storage/signed-url";

export const disputeEvidenceBucket = "dispute-evidence";
const historicalBucket = "provider-documents";
const buckets = [disputeEvidenceBucket, historicalBucket] as const;

const uuidFile =
  /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}\.(?:jpe?g|png|webp)$/i;
const historicalFile = /^_\d{10,13}_[a-z0-9]{1,12}\.(?:jpe?g|png|webp)$/i;

export function disputeEvidenceReference(
  value: unknown,
  reporterId: string,
  bookingId: string,
) {
  const reporter = sanitizeUUID(reporterId);
  const booking = sanitizeUUID(bookingId);
  if (typeof value !== "string" || !reporter || !booking) return null;

  let bucket: (typeof buckets)[number] = disputeEvidenceBucket;
  let path = value;
  if (/^https?:\/\//i.test(value)) {
    try {
      const { pathname } = new URL(value);
      const root = "/storage/v1/object/public/";
      const recordedBucket = buckets.find((name) =>
        pathname.startsWith(root + name + "/"),
      );
      if (!recordedBucket) return null;
      bucket = recordedBucket;
      const prefix = root + bucket + "/";
      path = decodeURIComponent(pathname.slice(prefix.length));
    } catch {
      return null;
    }
  }

  const prefix = reporter + "/" + booking + "/";
  if (
    bucket === disputeEvidenceBucket &&
    path.startsWith(prefix) &&
    uuidFile.test(path.slice(prefix.length))
  ) {
    return { bucket, path };
  }

  // The original uploader used an inner bucket-named folder and a flat key.
  const legacyPrefix = "dispute-evidence/" + reporter + "/" + booking;
  if (
    path.startsWith(legacyPrefix) &&
    historicalFile.test(path.slice(legacyPrefix.length))
  ) {
    return { bucket, path };
  }
  return null;
}

export async function getDisputeEvidenceUrls(
  values: unknown[],
  reporterId: string,
  bookingId: string,
) {
  const references = values.map((value) =>
    disputeEvidenceReference(value, reporterId, bookingId),
  );
  const [current, historical] = await Promise.all(
    buckets.map((bucket) =>
      createSignedUrls(
        bucket,
        references.map((reference) =>
          reference?.bucket === bucket ? reference.path : null,
        ),
      ),
    ),
  );
  return current.map((url, index) => url ?? historical[index] ?? null);
}

export async function disputeImageExtension(file: File) {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer());
  const matches = (offset: number, signature: number[]) =>
    signature.every((byte, index) => bytes[offset + index] === byte);

  switch (file.type) {
    case "image/jpeg":
      return matches(0, [0xff, 0xd8, 0xff]) ? "jpeg" : null;
    case "image/png":
      return matches(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
        ? "png"
        : null;
    case "image/webp":
      return matches(0, [0x52, 0x49, 0x46, 0x46]) &&
        matches(8, [0x57, 0x45, 0x42, 0x50])
        ? "webp"
        : null;
    default:
      return null;
  }
}
