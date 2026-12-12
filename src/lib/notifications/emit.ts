/**
 * Notifications that fire from the action that caused them.
 *
 * Rental applications and repair requests are saved before their alert runs.
 * A disabled alert, missing address or email failure does not invalidate the
 * saved request. The admin client resolves the recipient from the listing or
 * repair record and reads the landlord's private notification preferences.
 */

import { createAdminClient } from "@/lib/supabase/admin";
import { sendNotificationEmail } from "@/lib/email";
import { dedupeKey, preferencesFrom, type PlannedNotice } from "./plan";
import { renderNotice } from "./render";

/**
 * Tell a landlord that somebody has applied for one of their listings.
 *
 * Takes the listing and the applicant, never the landlord: the owner is
 * resolved from the listing so that the caller cannot choose who gets mail.
 */
export async function notifyApplicationSubmitted(input: {
  listingId: string;
  applicantUserId: string;
  applicantName: string;
}): Promise<void> {
  try {
    const admin = createAdminClient();

    const { data: listing } = await admin
      .from("listings")
      .select("id, landlord_id, title, area")
      .eq("id", input.listingId)
      .maybeSingle();
    if (!listing?.landlord_id) return;

    const landlordId = listing.landlord_id as string;

    const [{ data: profile }, { data: settings }] = await Promise.all([
      admin.from("profiles").select("email").eq("id", landlordId).maybeSingle(),
      admin
        .from("landlord_settings")
        .select("*")
        .eq("landlord_id", landlordId)
        .maybeSingle(),
    ]);

    const to = profile?.email;
    if (!to) return;

    const prefs = preferencesFrom(
      landlordId,
      settings as Record<string, unknown> | null,
    );
    // Off means off. No row is written for a suppressed notice: the unique
    // index covers 'sent' only, so suppressed rows would accumulate without
    // ever preventing anything.
    if (!prefs.notify_application_submitted) return;

    // One notice per applicant per listing. That matches the partial unique
    // index on (listing_id, applicant_id) for open applications, so a tenant
    // cannot generate mail by re-submitting.
    const key = dedupeKey({
      kind: "application_submitted",
      recipient: landlordId,
      subjectId: input.listingId,
      period: input.applicantUserId,
    });

    const { data: already } = await admin
      .from("notification_log")
      .select("id")
      .eq("landlord_id", landlordId)
      .eq("dedupe_key", key)
      .eq("status", "sent")
      .maybeSingle();
    if (already) return;

    const notice: PlannedNotice = {
      kind: "application_submitted",
      landlordId,
      recipientKind: "landlord",
      tenantId: null,
      toEmail: to,
      subjectType: "lease",
      subjectId: input.listingId,
      period: null,
      dedupeKey: key,
      data: {
        applicant: input.applicantName,
        listing: String(listing.title ?? "your listing"),
        area: String(listing.area ?? ""),
      },
    };

    const rendered = renderNotice(notice);
    const result = await sendNotificationEmail({
      to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    // Written after the send, and a failure is recorded as a failure so the
    // row does not block a later retry.
    const { error } = await admin.from("notification_log").insert({
      landlord_id: landlordId,
      recipient_kind: "landlord",
      tenant_id: null,
      channel: "email",
      kind: "application_submitted",
      dedupe_key: key,
      subject_type: "listing",
      subject_id: input.listingId,
      period: null,
      status: result.success ? "sent" : "failed",
      error: result.success ? null : (result.error ?? "unknown").slice(0, 500),
    });
    if (error && error.code !== "23505") {
      console.error("[Notify] application log write failed:", error.message);
    }
    if (!result.success) {
      console.error("[Notify] application email failed:", result.error);
    }
  } catch (e) {
    // The application is already saved. Nothing here may surface to the
    // applicant as a failure.
    console.error("[Notify] application notification threw:", e);
  }
}

/**
 * Tell a landlord a tenant has reported a repair.
 *
 * The saved report determines the recipient and its property. The caller
 * invokes this after creation so repeated submissions do not trigger mail.
 */
export async function notifyRepairReported(input: {
  requestId: string;
}): Promise<void> {
  try {
    const admin = createAdminClient();

    const { data: req } = await admin
      .from("maintenance_requests")
      // prettier-ignore
      .select("id, landlord_id, tenant_id, unit_id, category, urgency")
      .eq("id", input.requestId)
      .maybeSingle();
    if (!req?.landlord_id) return;

    const landlordId = req.landlord_id as string;

    const [
      { data: profile },
      { data: settings },
      { data: unit },
    ] = await Promise.all([
      admin.from("profiles").select("email").eq("id", landlordId).maybeSingle(),
      admin
        .from("landlord_settings")
        .select("*")
        .eq("landlord_id", landlordId)
        .maybeSingle(),
      req.unit_id
        ? admin
            .from("units")
            .select("unit_number, building_id")
            .eq("id", req.unit_id)
            .eq("landlord_id", landlordId)
            .maybeSingle()
        : Promise.resolve({ data: null }),
    ]);

    const to = profile?.email;
    if (!to) return;

    const prefs = preferencesFrom(
      landlordId,
      settings as Record<string, unknown> | null,
    );
    if (!prefs.notify_maintenance_submitted) return;

    const { data: building } = unit?.building_id
      ? await admin
          .from("buildings")
          .select("name")
          .eq("id", unit.building_id)
          .eq("landlord_id", landlordId)
          .maybeSingle()
      : { data: null };

    // Honor the existing delivery log for this saved request.
    const key = dedupeKey({
      kind: "maintenance_submitted",
      recipient: landlordId,
      subjectId: req.id,
      period: null,
    });

    const { data: already } = await admin
      .from("notification_log")
      .select("id")
      .eq("landlord_id", landlordId)
      .eq("dedupe_key", key)
      .eq("status", "sent")
      .maybeSingle();
    if (already) return;

    const notice: PlannedNotice = {
      kind: "maintenance_submitted",
      landlordId,
      recipientKind: "landlord",
      tenantId: (req.tenant_id as string | null) ?? null,
      toEmail: to,
      subjectType: "maintenance_request",
      subjectId: req.id,
      period: null,
      dedupeKey: key,
      data: {
        unit: unit?.unit_number ?? "",
        building: building?.name ?? "",
        category: String(req.category ?? ""),
        urgency: String(req.urgency ?? "normal"),
      },
    };

    const rendered = renderNotice(notice);
    const result = await sendNotificationEmail({
      to,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });

    const { error } = await admin.from("notification_log").insert({
      landlord_id: landlordId,
      recipient_kind: "landlord",
      tenant_id: (req.tenant_id as string | null) ?? null,
      channel: "email",
      kind: "maintenance_submitted",
      dedupe_key: key,
      subject_type: notice.subjectType,
      subject_id: req.id,
      period: null,
      status: result.success ? "sent" : "failed",
      error: result.success ? null : (result.error ?? "unknown").slice(0, 500),
    });
    if (error && error.code !== "23505") {
      console.error("[Notify] repair log write failed:", error.message);
    }
    if (!result.success) {
      console.error("[Notify] repair email failed:", result.error);
    }
  } catch (e) {
    console.error("[Notify] repair notification threw:", e);
  }
}
