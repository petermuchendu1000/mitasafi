"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { getCachedUser } from "@/lib/cache/queries";
import { DISPUTABLE_BOOKING_STATUSES } from "@/lib/constants/booking";
import {
  DISPUTE_REASONS,
  DISPUTE_RESOLUTIONS,
  DISPUTE_DESCRIPTION_MIN,
  DISPUTE_DESCRIPTION_MAX,
  DISPUTE_PHOTO_LIMIT,
  DISPUTE_PHOTO_MAX_BYTES,
} from "@/lib/constants/disputes";
import { notifyProviderDisputeFiled } from "@/lib/notifications/triggers";
import { sanitizeUUID } from "@/lib/security/sanitize";
import {
  disputeEvidenceBucket,
  disputeImageExtension,
  getDisputeEvidenceUrls,
} from "@/lib/storage/dispute-evidence";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import type { BookingDispute, DisputeActionResult } from "@/types/bookings";

type Admin = ReturnType<typeof createAdminClient>;
const reportError = "We couldn’t send your report. Please try again.";
const unavailable =
  "This booking can’t accept a new report. Check your booking for updates.";

function revalidateDisputeCaches(bookingId: string) {
  revalidatePath("/dashboard/bookings");
  revalidatePath("/dashboard/bookings/" + bookingId);
  revalidatePath("/dashboard/bookings/" + bookingId + "/dispute");
  revalidatePath("/dashboard/provider/jobs");
  revalidatePath("/dashboard/provider/jobs/" + bookingId);
  revalidatePath("/dashboard/provider");
  revalidatePath("/admin/disputes");
}

async function removeEvidence(admin: Admin, paths: string[]) {
  if (!paths.length) return;
  try {
    const { error } = await admin.storage
      .from(disputeEvidenceBucket)
      .remove(paths);
    if (error) console.error("[Dispute] Evidence cleanup failed:", error.name);
  } catch {
    console.error("[Dispute] Evidence cleanup request failed.");
  }
}

async function notifyProvider(
  admin: Admin,
  providerId: string,
  serviceId: string,
  bookingId: string,
  customerId: string,
  disputeType: string,
) {
  try {
    const [{ data: provider }, { data: service }, { data: profile }] =
      await Promise.all([
        admin
          .from("service_providers")
          .select("user_id")
          .eq("id", providerId)
          .maybeSingle(),
        admin.from("services").select("name").eq("id", serviceId).maybeSingle(),
        admin
          .from("profiles")
          .select("full_name")
          .eq("id", customerId)
          .maybeSingle(),
      ]);
    if (provider?.user_id) {
      await notifyProviderDisputeFiled({
        providerUserId: provider.user_id,
        providerId,
        bookingId,
        customerName: profile?.full_name ?? "A customer",
        serviceName: service?.name ?? "your service",
        disputeType,
      });
    }
  } catch {
    console.error("[Dispute] Provider notification failed.");
  }
}

export async function fileDispute(
  formData: FormData,
): Promise<DisputeActionResult> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { success: false, error: "Please sign in to file a dispute." };
    }

    const bookingInput = formData.get("bookingId");
    const bookingId =
      typeof bookingInput === "string" ? sanitizeUUID(bookingInput) : null;
    const disputeType = formData.get("disputeType");
    const descriptionInput = formData.get("description");
    const description =
      typeof descriptionInput === "string" ? descriptionInput.trim() : "";
    const desiredResolution = formData.get("desiredResolution");

    if (!bookingId) return { success: false, error: "Booking not found." };
    if (
      typeof disputeType !== "string" ||
      !Object.hasOwn(DISPUTE_REASONS, disputeType)
    ) {
      return { success: false, error: "Please select a valid dispute reason." };
    }
    if (description.length < DISPUTE_DESCRIPTION_MIN) {
      return {
        success: false,
        error:
          "Add a little more detail (at least " +
          DISPUTE_DESCRIPTION_MIN +
          " characters).",
      };
    }
    if (description.length > DISPUTE_DESCRIPTION_MAX) {
      return {
        success: false,
        error:
          "Description must be " +
          DISPUTE_DESCRIPTION_MAX +
          " characters or less.",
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

    const evidence = new Map<number, { file: File; extension: string }>();
    for (const [field, value] of formData) {
      if (!field.startsWith("evidence_")) continue;
      const index = /^evidence_(0|[1-9]\d*)$/.exec(field);
      const position = Number(index?.[1]);
      if (!index || position >= DISPUTE_PHOTO_LIMIT || evidence.has(position)) {
        return {
          success: false,
          error: "You can add up to " + DISPUTE_PHOTO_LIMIT + " photos.",
        };
      }
      if (
        !(value instanceof File) ||
        value.size === 0 ||
        value.size > DISPUTE_PHOTO_MAX_BYTES
      ) {
        return {
          success: false,
          error: "Choose JPEG, PNG, or WebP images up to 5 MB each.",
        };
      }
      const extension = await disputeImageExtension(value);
      if (!extension) {
        return {
          success: false,
          error: "Choose JPEG, PNG, or WebP images up to 5 MB each.",
        };
      }
      evidence.set(position, { file: value, extension });
    }

    const admin = createAdminClient();
    const { data: booking, error: bookingError } = await admin
      .from("bookings")
      .select("status, provider_id, service_id")
      .eq("id", bookingId)
      .eq("customer_id", user.id)
      .maybeSingle();
    if (bookingError) return { success: false, error: reportError };
    if (!booking) return { success: false, error: "Booking not found." };

    // Skip file uploads on a stale form or for a previously received report.
    const { data: active, error: activeError } = await admin
      .from("booking_disputes")
      .select("id")
      .eq("booking_id", bookingId)
      .in("status", ["open", "investigating"])
      .order("created_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (activeError) return { success: false, error: reportError };
    if (active) {
      revalidateDisputeCaches(bookingId);
      return { success: true, disputeId: active.id };
    }
    if (
      !booking.status ||
      !DISPUTABLE_BOOKING_STATUSES.includes(booking.status)
    ) {
      return { success: false, error: unavailable };
    }

    const evidencePaths: string[] = [];
    for (const { file, extension } of evidence.values()) {
      const path =
        user.id + "/" + bookingId + "/" + crypto.randomUUID() + "." + extension;
      // The upload can succeed even if its HTTP response is lost.
      evidencePaths.push(path);
      try {
        const { error } = await admin.storage
          .from(disputeEvidenceBucket)
          .upload(path, file, {
            contentType: file.type,
            upsert: false,
          });
        if (error) throw error;
      } catch {
        await removeEvidence(admin, evidencePaths);
        return {
          success: false,
          error: "We couldn’t upload your photos. Please try again.",
        };
      }
    }

    const disputeId = crypto.randomUUID();
    const submitted = (
      id: string,
      providerId: string | null,
      serviceId: string | null,
    ) => {
      if (providerId && serviceId) {
        after(() =>
          notifyProvider(
            admin,
            providerId,
            serviceId,
            bookingId,
            user.id,
            disputeType,
          ),
        );
      }
      revalidateDisputeCaches(bookingId);
      return { success: true, disputeId: id };
    };

    const recoverFiling = async (): Promise<DisputeActionResult> => {
      // Retain the uploads when the database may have committed after a transport error.
      try {
        const { data } = await admin
          .from("booking_disputes")
          .select("id")
          .eq("id", disputeId)
          .eq("booking_id", bookingId)
          .eq("reported_by", user.id)
          .maybeSingle();
        if (data)
          return submitted(data.id, booking.provider_id, booking.service_id);
      } catch {
        console.error(
          "[Dispute] Could not confirm the report after a transport error.",
        );
      }
      return {
        success: false,
        error:
          "We couldn’t confirm your report. Reload your booking to check for updates.",
      };
    };

    const result = await Promise.resolve()
      .then(() =>
        admin
          .rpc("file_booking_dispute", {
            p_booking_id: bookingId,
            p_customer_id: user.id,
            p_dispute_id: disputeId,
            p_dispute_type: disputeType,
            p_description: description,
            p_desired_resolution: desiredResolution,
            p_evidence_paths: evidencePaths,
          })
          .maybeSingle(),
      )
      .catch(() => null);
    if (!result) return recoverFiling();
    if (result.error) {
      console.error("[Dispute] Filing RPC failed:", result.error.code);
      // PostgreSQL rolled back the writes or PostgREST never found the RPC.
      if (
        result.error.code === "PGRST202" ||
        (/^[0-9A-Z]{5}$/.test(result.error.code) &&
          !/^(08|40003)/.test(result.error.code))
      ) {
        await removeEvidence(admin, evidencePaths);
        return { success: false, error: reportError };
      }
      return recoverFiling();
    }

    const filed = result.data;
    if (!filed) return recoverFiling();
    if (filed.outcome === "filed" && filed.dispute_id) {
      return submitted(filed.dispute_id, filed.provider_id, filed.service_id);
    }
    if (filed.outcome === "existing" && filed.dispute_id) {
      if (filed.dispute_id !== disputeId)
        await removeEvidence(admin, evidencePaths);
      return submitted(filed.dispute_id, null, null);
    }
    if (
      filed.outcome === "not-found" ||
      filed.outcome === "unavailable" ||
      filed.outcome === "invalid" ||
      filed.outcome === "invalid-evidence"
    ) {
      await removeEvidence(admin, evidencePaths);
      return {
        success: false,
        error:
          filed.outcome === "not-found"
            ? "Booking not found."
            : filed.outcome === "unavailable"
              ? unavailable
              : reportError,
      };
    }
    return recoverFiling();
  } catch {
    console.error("[Dispute] Unexpected filing error.");
    return { success: false, error: reportError };
  }
}

/** Load the latest booking report for an authenticated participant. */
export async function getDisputeForBooking(bookingId: string): Promise<{
  dispute: BookingDispute | null;
  photos?: (string | null)[];
  error?: string;
}> {
  try {
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return { dispute: null, error: "Please sign in." };
    }
    const id = sanitizeUUID(bookingId);
    if (!id) return { dispute: null, error: "Booking not found." };
    const supabase = await createClient();
    const { data: dispute, error } = await supabase
      .from("booking_disputes")
      .select(
        "id, booking_id, reported_by, reported_by_role, dispute_type, severity, description, evidence_urls, desired_resolution, status, resolution, resolved_at, refund_amount, refund_status, refund_review_reason, refund_confirmed_at, created_at, updated_at",
      )
      .eq("booking_id", id)
      .order("created_at", { ascending: false, nullsFirst: false })
      .order("id")
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("[Dispute] Participant report lookup failed:", error.code);
      return { dispute: null, error: "Failed to load dispute." };
    }
    const photos =
      dispute && Array.isArray(dispute.evidence_urls)
        ? await getDisputeEvidenceUrls(
            dispute.evidence_urls,
            dispute.reported_by,
            dispute.booking_id,
          )
        : [];
    return {
      dispute: dispute
        ? ({ ...dispute, resolved_by: null } as BookingDispute)
        : null,
      photos,
    };
  } catch {
    console.error("[Dispute] Unexpected participant report error.");
    return { dispute: null, error: "An unexpected error occurred." };
  }
}
