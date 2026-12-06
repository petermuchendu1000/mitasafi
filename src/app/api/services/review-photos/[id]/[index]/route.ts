import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { downloadReviewPhoto } from "@/lib/storage/review-photo-storage";
import {
  getReviewPhotoReferences,
  reviewEvidenceSchema,
} from "@/lib/storage/review-photos";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type RouteParams = Promise<{ id: string; index: string }>;
const uuid = z.string().uuid();
const indexSchema = z
  .string()
  .regex(/^[0-4]$/)
  .transform(Number);
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

function missing() {
  return new NextResponse(null, { status: 404, headers });
}

function unavailable() {
  return new NextResponse(null, { status: 503, headers });
}

async function getImageType(blob: Blob) {
  const bytes = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
  const matches = (offset: number, signature: number[]) =>
    signature.every((byte, index) => bytes[offset + index] === byte);

  if (matches(0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (matches(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    return "image/png";
  if (
    matches(0, [0x52, 0x49, 0x46, 0x46]) &&
    matches(8, [0x57, 0x45, 0x42, 0x50])
  )
    return "image/webp";
  return null;
}

async function getPublicPhotoSet(id: string) {
  const supabase = await createClient();
  const { data: review, error } = await supabase
    .from("reviews")
    .select("review_photos,reviewer_id,provider_id")
    .eq("id", id)
    .eq("is_hidden", false)
    .maybeSingle();
  if (error) throw error;
  if (!review) return null;

  const { data: provider, error: providerError } = await supabase
    .from("service_providers")
    .select("id")
    .eq("id", review.provider_id)
    .eq("account_status", "active")
    .maybeSingle();
  if (providerError) throw providerError;
  if (!provider) return null;

  return { photos: review.review_photos, reviewerId: review.reviewer_id };
}

async function getReportPhotoSet(id: string, reportId: string) {
  const { error: authError } = await requireAdmin();
  if (authError) return null;

  const { data: report, error } = await createAdminClient()
    .from("review_reports")
    .select("reviewed_evidence,review:reviews!inner(review_photos,reviewer_id)")
    .eq("id", reportId)
    .eq("review_id", id)
    .maybeSingle();
  if (error) throw error;
  if (!report) return null;

  const snapshot = reviewEvidenceSchema.safeParse(report.reviewed_evidence);
  return {
    photos: snapshot.success
      ? snapshot.data.review_photos
      : report.review.review_photos,
    reviewerId: report.review.reviewer_id,
  };
}

export async function GET(
  request: NextRequest,
  { params }: { params: RouteParams },
) {
  const raw = await params;
  const id = uuid.safeParse(raw.id);
  const index = indexSchema.safeParse(raw.index);
  const reports = request.nextUrl.searchParams.getAll("report");
  const report = uuid.optional().safeParse(reports[0]);
  if (!id.success || !index.success || !report.success || reports.length > 1)
    return missing();

  try {
    const photoSet = report.data
      ? await getReportPhotoSet(id.data, report.data)
      : await getPublicPhotoSet(id.data);
    if (!photoSet) return missing();

    const reference = getReviewPhotoReferences(
      photoSet.photos,
      photoSet.reviewerId,
    )[index.data];
    if (!reference) return missing();

    const photo = await downloadReviewPhoto(reference);
    if (!photo) return missing();

    const contentType = await getImageType(photo);
    if (!contentType) return missing();

    return new NextResponse(photo.stream(), {
      headers: {
        ...headers,
        "Content-Disposition": "inline",
        "Content-Type": contentType,
      },
    });
  } catch {
    return unavailable();
  }
}
