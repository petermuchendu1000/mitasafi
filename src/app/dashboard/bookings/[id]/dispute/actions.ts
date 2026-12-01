"use server";

// =============================================================================
// MITASAFI: DISPUTE SERVER ACTIONS (SC-5)
// =============================================================================
// Server actions for the dispute and refund flow:
//   - fileDispute: Customer files a dispute → booking transitions to "disputed"
//   - getDisputeForBooking: Fetch existing dispute for a booking
//
// Follows the established booking-lifecycle pattern:
//   1. Authenticate caller
//   2. Verify customer ownership
//   3. Validate current booking status allows dispute filing
//   4. Set audit context for the auto-log trigger
//   5. Insert dispute row + update booking status
//   6. Fire notifications
//   7. Revalidate caches
// =============================================================================

import { revalidatePath } from "next/cache";
import { createAdminClient } from "@/lib/supabase/admin";
import { getCachedUser } from "@/lib/cache/queries";
import { DISPUTABLE_BOOKING_STATUSES } from "@/lib/constants/booking";
import {
  DISPUTE_REASONS,
  DISPUTE_RESOLUTIONS,
  DISPUTE_DESCRIPTION_MIN,
  DISPUTE_DESCRIPTION_MAX,
  DISPUTE_PHOTO_LIMIT,
  DISPUTE_PHOTO_MAX_BYTES,
  DISPUTE_PHOTO_TYPES,
} from "@/lib/constants/disputes";
import { setAuditContext } from "@/lib/services/audit-context";
import { createSignedUrls } from "@/lib/storage/signed-url";
import { notifyProviderDisputeFiled } from "@/lib/notifications/triggers";
import type {
  DisputeType,
  DesiredResolution,
  BookingDispute,
  DisputeActionResult,
} from "@/types/bookings";

// =============================================================================
// CONSTANTS
// =============================================================================

const evidenceBucket = "dispute-evidence";

function getEvidencePath(value: unknown): string | null {
  if (typeof value !== "string" || !value) return null;
  if (!/^https?:\/\//i.test(value)) return value;

  // Older reports stored the public URL of an object in this private bucket.
  try {
    const prefix = "/storage/v1/object/public/dispute-evidence/";
    const pathname = new URL(value).pathname;
    return pathname.startsWith(prefix)
      ? decodeURIComponent(pathname.slice(prefix.length))
      : null;
  } catch {
    return null;
  }
}

// =============================================================================
// CACHE REVALIDATION
// =============================================================================

function revalidateDisputeCaches(bookingId: string): void {
  revalidatePath("/dashboard/bookings");
  revalidatePath(`/dashboard/bookings/${bookingId}`);
  revalidatePath(`/dashboard/bookings/${bookingId}/dispute`);
  revalidatePath("/dashboard/provider/jobs");
  revalidatePath("/dashboard/provider");
}

// =============================================================================
// FILE DISPUTE
// =============================================================================

/**
 * Customer files a dispute against a booking.
 *
 * Flow:
 *   1. Authenticate + verify customer ownership
 *   2. Validate booking is in a disputable status
 *   3. Check no existing open dispute for this booking
 *   4. Upload evidence files to storage (if provided)
 *   5. Insert booking_disputes row
 *   6. Transition booking status to "disputed"
 *   7. Notify provider
 *   8. Revalidate caches
 *
 * @param formData - FormData with fields: bookingId, disputeType, description,
 *                   desiredResolution, and optional evidence_* file entries.
 */
export async function fileDispute(
  formData: FormData,
): Promise<DisputeActionResult> {
  try {
    // ── 1. Authenticate ──
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { success: false, error: "Please sign in to file a dispute." };
    }

    // ── 2. Extract & validate form fields ──
    const bookingId = formData.get("bookingId") as string;
    const disputeType = formData.get("disputeType") as string;
    const descriptionInput = formData.get("description");
    const description =
      typeof descriptionInput === "string" ? descriptionInput.trim() : "";
    const desiredResolution = formData.get("desiredResolution") as string;

    if (!bookingId) {
      return { success: false, error: "Booking ID is required." };
    }

    if (
      typeof disputeType !== "string" ||
      !Object.hasOwn(DISPUTE_REASONS, disputeType)
    ) {
      return { success: false, error: "Please select a valid dispute reason." };
    }

    if (description.length < DISPUTE_DESCRIPTION_MIN) {
      return {
        success: false,
        error: `Add a little more detail (at least ${DISPUTE_DESCRIPTION_MIN} characters).`,
      };
    }

    if (description.length > DISPUTE_DESCRIPTION_MAX) {
      return {
        success: false,
        error: `Description must be ${DISPUTE_DESCRIPTION_MAX} characters or less.`,
      };
    }

    if (
      typeof desiredResolution !== "string" ||
      !Object.hasOwn(DISPUTE_RESOLUTIONS, desiredResolution)
    ) {
      return {
        success: false,
        error: "Please select your desired resolution.",
      };
    }

    // ── 3. Verify customer ownership ──
    const admin = createAdminClient();

    const { data: booking, error: bookingError } = await admin
      .from("bookings")
      .select(
        "id, customer_id, provider_id, status, service_id, agreed_price, quoted_price",
      )
      .eq("id", bookingId)
      .single();

    if (bookingError || !booking) {
      return { success: false, error: "Booking not found." };
    }

    if (booking.customer_id !== user.id) {
      return { success: false, error: "This booking does not belong to you." };
    }

    // ── 4. Validate booking status ──
    if (
      !booking.status ||
      !DISPUTABLE_BOOKING_STATUSES.includes(booking.status)
    ) {
      return {
        success: false,
        error:
          "This booking can’t accept a new report. Check your booking for updates.",
      };
    }

    // ── 5. Check for existing open dispute ──
    const { data: existingDispute, error: existingDisputeError } = await admin
      .from("booking_disputes")
      .select("id, status")
      .eq("booking_id", bookingId)
      .in("status", ["open", "investigating"])
      .limit(1)
      .maybeSingle();

    if (existingDispute) {
      return {
        success: false,
        error: "There is already an active dispute for this booking.",
      };
    }
    if (existingDisputeError) {
      return {
        success: false,
        error: "We couldn’t check for an existing report. Please try again.",
      };
    }

    // ── 6. Upload evidence files ──
    const evidencePaths: string[] = [];
    const evidenceFiles: File[] = [];

    // FormData may contain files keyed as "evidence_0", "evidence_1", etc.
    for (let i = 0; i < DISPUTE_PHOTO_LIMIT; i++) {
      const file = formData.get(`evidence_${i}`) as File | null;
      if (!file || !(file instanceof File) || file.size === 0) continue;
      evidenceFiles.push(file);
    }

    for (const file of evidenceFiles) {
      if (!DISPUTE_PHOTO_TYPES.includes(file.type)) {
        return {
          success: false,
          error: `File "${file.name}" has an unsupported format. Only JPEG, PNG, and WebP are allowed.`,
        };
      }
      if (file.size > DISPUTE_PHOTO_MAX_BYTES) {
        return {
          success: false,
          error: `File "${file.name}" exceeds the 5 MB size limit.`,
        };
      }
    }

    // Upload each file to Supabase storage
    for (const file of evidenceFiles) {
      const fileExt = file.type.split("/")[1];
      const fileName = `${user.id}/${bookingId}/${crypto.randomUUID()}.${fileExt}`;

      const { data: uploadData, error: uploadError } = await admin.storage
        .from(evidenceBucket)
        .upload(fileName, file, {
          contentType: file.type,
          upsert: false,
        });

      if (uploadError) {
        console.error("[Dispute] Evidence upload failed:", uploadError);
        if (evidencePaths.length) {
          await admin.storage.from(evidenceBucket).remove(evidencePaths);
        }
        return {
          success: false,
          error: `Failed to upload evidence file "${file.name}". Please try again.`,
        };
      }

      evidencePaths.push(uploadData.path);
    }

    // ── 7. Set audit context ──
    await setAuditContext(admin, user.id, "customer");

    // ── 8. Insert dispute row ──
    const { data: dispute, error: disputeError } = await admin
      .from("booking_disputes")
      .insert({
        booking_id: bookingId,
        reported_by: user.id,
        reported_by_role: "customer",
        dispute_type: disputeType,
        description,
        desired_resolution: desiredResolution,
        evidence_urls: evidencePaths.length > 0 ? evidencePaths : null,
        // severity is auto-assigned by the DB trigger
      })
      .select("id")
      .single();

    if (disputeError) {
      console.error("[Dispute] Insert failed:", disputeError);
      return {
        success: false,
        error: "Failed to file dispute. Please try again.",
      };
    }

    // ── 9. Transition booking to "disputed" ──
    const { error: statusError } = await admin
      .from("bookings")
      .update({ status: "disputed" })
      .eq("id", bookingId);

    if (statusError) {
      console.error("[Dispute] Booking status update failed:", statusError);
      // Dispute row was created — still return success but log the issue.
      // The booking status can be reconciled by admin.
    }

    // ── 10. Notify provider ──
    if (booking.provider_id) {
      const { data: provider } = await admin
        .from("service_providers")
        .select("user_id, business_name")
        .eq("id", booking.provider_id)
        .single();

      const { data: service } = await admin
        .from("services")
        .select("name")
        .eq("id", booking.service_id)
        .single();

      const { data: profile } = await admin
        .from("profiles")
        .select("full_name")
        .eq("id", user.id)
        .single();

      if (provider?.user_id) {
        notifyProviderDisputeFiled({
          providerUserId: provider.user_id,
          providerId: booking.provider_id,
          bookingId,
          customerName: profile?.full_name ?? "A customer",
          serviceName: service?.name ?? "your service",
          disputeType: disputeType as DisputeType,
        }).catch((err) =>
          console.error("[Dispute] Provider notification failed:", err),
        );
      }
    }

    // ── 11. Revalidate caches ──
    revalidateDisputeCaches(bookingId);

    return { success: true, disputeId: dispute.id };
  } catch (err) {
    console.error("[Dispute] fileDispute unexpected error:", err);
    return { success: false, error: "An unexpected error occurred." };
  }
}

// =============================================================================
// GET DISPUTE FOR BOOKING
// =============================================================================

/**
 * Fetch the most recent dispute for a given booking.
 * Returns null if no dispute exists.
 * Only the booking's customer or provider can view it.
 */
export async function getDisputeForBooking(
  bookingId: string,
): Promise<{
  dispute: BookingDispute | null;
  photos?: (string | null)[];
  error?: string;
}> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { dispute: null, error: "Please sign in." };
    }

    const admin = createAdminClient();

    // Verify caller is the customer or provider for this booking
    const { data: booking, error: bookingError } = await admin
      .from("bookings")
      .select("id, customer_id, provider_id")
      .eq("id", bookingId)
      .single();

    if (bookingError || !booking) {
      return { dispute: null, error: "Booking not found." };
    }

    // Check if the provider_id resolves to this user
    const isCustomer = booking.customer_id === user.id;
    let isProvider = false;
    if (!isCustomer && booking.provider_id) {
      const { data: provider } = await admin
        .from("service_providers")
        .select("user_id")
        .eq("id", booking.provider_id)
        .single();
      isProvider = provider?.user_id === user.id;
    }

    if (!isCustomer && !isProvider) {
      return {
        dispute: null,
        error: "You do not have access to this booking.",
      };
    }

    // Fetch the latest dispute
    const { data: dispute, error: disputeError } = await admin
      .from("booking_disputes")
      .select("*")
      .eq("booking_id", bookingId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (disputeError) {
      console.error("[Dispute] getDisputeForBooking error:", disputeError);
      return { dispute: null, error: "Failed to load dispute." };
    }

    const paths = Array.isArray(dispute?.evidence_urls)
      ? dispute.evidence_urls.map(getEvidencePath)
      : [];
    const photos = paths.length
      ? await createSignedUrls(evidenceBucket, paths)
      : [];
    return { dispute: dispute as BookingDispute | null, photos };
  } catch (err) {
    console.error("[Dispute] getDisputeForBooking unexpected error:", err);
    return { dispute: null, error: "An unexpected error occurred." };
  }
}
