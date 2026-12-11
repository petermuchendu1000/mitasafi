import "server-only";

import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { createAdminClient } from "@/lib/supabase/admin";

export const adminAuditFamilies = {
  all: "All activity",
  accounts: "Accounts and access",
  verification: "Provider verification",
  reviews: "Review moderation",
  providers: "Provider accounts",
  catalog: "Service catalog",
  disputes: "Booking disputes",
  payments: "Booking payments",
  payouts: "Provider payouts",
  other: "Other activity",
} as const;

type AuditFamily = keyof typeof adminAuditFamilies;
type EventFamily = Exclude<AuditFamily, "all">;

export const adminAuditActions = {
  admin_role_granted: { family: "accounts", label: "Admin access granted" },
  admin_role_revoked: { family: "accounts", label: "Admin access revoked" },
  account_erased: { family: "accounts", label: "Account erased" },
  provider_verification_approved: {
    family: "verification",
    label: "Provider verification approved",
  },
  provider_verification_rejected: {
    family: "verification",
    label: "Provider verification corrections requested",
  },
  review_report_kept: { family: "reviews", label: "Reported review kept" },
  review_report_hidden: { family: "reviews", label: "Reported review hidden" },
  review_report_warned: { family: "reviews", label: "Review warning issued" },
  review_report_restored: { family: "reviews", label: "Review restored" },
  provider_account_suspended: {
    family: "providers",
    label: "Provider suspended",
  },
  provider_account_reactivated: {
    family: "providers",
    label: "Provider reactivated",
  },
  service_catalog_created: {
    family: "catalog",
    label: "Catalog entry created",
  },
  service_catalog_updated: {
    family: "catalog",
    label: "Catalog entry updated",
  },
  booking_dispute_investigating: {
    family: "disputes",
    label: "Dispute investigation opened",
  },
  booking_dispute_resolved: { family: "disputes", label: "Dispute resolved" },
  booking_dispute_closed: { family: "disputes", label: "Dispute closed" },
  booking_dispute_refund_referred: {
    family: "disputes",
    label: "Refund referred for review",
  },
  booking_dispute_refund_declined: {
    family: "disputes",
    label: "Refund request declined",
  },
  booking_dispute_refund_approved: {
    family: "disputes",
    label: "Refund approved",
  },
  booking_dispute_refund_processed: {
    family: "disputes",
    label: "Refund payment confirmed",
  },
  booking_payment_reconciliation_record_settlement: {
    family: "payments",
    label: "Booking payment recorded",
  },
  booking_payment_reconciliation_attach_receipt: {
    family: "payments",
    label: "Payment receipt linked",
  },
  booking_payment_reconciliation_sync_booking: {
    family: "payments",
    label: "Booking payment status repaired",
  },
  booking_payment_reconciliation_dismiss_no_charge: {
    family: "payments",
    label: "Payment closed with no charge",
  },
  booking_payment_reconciliation_flag_for_review: {
    family: "payments",
    label: "Payment flagged for review",
  },
  booking_payment_reconciliation_add_note: {
    family: "payments",
    label: "Payment review note added",
  },
  provider_payout_review_record_paid: {
    family: "payouts",
    label: "Payout recorded as paid",
  },
  provider_payout_review_record_no_transfer: {
    family: "payouts",
    label: "Payout returned to wallet",
  },
  provider_payout_review_flag_for_review: {
    family: "payouts",
    label: "Payout flagged for review",
  },
  provider_payout_review_clear_flag: {
    family: "payouts",
    label: "Payout review flag cleared",
  },
  provider_payout_review_add_note: {
    family: "payouts",
    label: "Payout review note added",
  },
  other_event: { family: "other", label: "Other event" },
} as const satisfies Record<string, { family: EventFamily; label: string }>;

type AuditAction = keyof typeof adminAuditActions;

export type AdminAuditFilters = {
  family: AuditFamily;
  action: AuditAction | null;
  reference: string | null;
  actor: string | null;
  from: string | null;
  to: string | null;
  before: string | null;
};
type AuditFilterKey = keyof AdminAuditFilters;
type AuditFilterIssues = Partial<Record<AuditFilterKey, string>>;
type AuditFilterInput = Partial<Record<AuditFilterKey, unknown>>;

const dayMs = 24 * 60 * 60 * 1000;
const pageSize = 25;
const timestampPattern =
  /^([1-9]\d{3}-\d{2}-\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,6})?(?:Z|[+-](?:0\d|1[0-5]):[0-5]\d)$/;

function isFamily(value: string): value is AuditFamily {
  return Object.hasOwn(adminAuditFamilies, value);
}

function isAction(value: string): value is AuditAction {
  return Object.hasOwn(adminAuditActions, value);
}

function localStart(date: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date)) return null;
  const midnight = new Date(`${date}T00:00:00.000Z`);
  if (
    !Number.isFinite(midnight.getTime()) ||
    !midnight.toISOString().startsWith(`${date}T`)
  ) {
    return null;
  }
  return new Date(`${date}T00:00:00+03:00`);
}

function isTimestamp(value: string) {
  const match = timestampPattern.exec(value);
  return Boolean(
    match && localStart(match[1]) && Number.isFinite(Date.parse(value)),
  );
}

function parseCursor(value: string) {
  const [occurredAt, rawId, extra] = value.split("~");
  if (extra !== undefined || !rawId || !isTimestamp(occurredAt)) return null;
  const id = sanitizeUUID(rawId);
  return id ? { occurredAt, id } : null;
}

export function readAdminAuditFilters(input: AuditFilterInput): {
  filters: AdminAuditFilters;
  issues: AuditFilterIssues;
} {
  const issues: AuditFilterIssues = {};
  const read = <T>(
    key: AuditFilterKey,
    parse: (value: string) => T | null,
    error: string,
  ) => {
    const raw = input[key];
    if (raw == null) return null;
    if (typeof raw === "string" && raw.length <= 90) {
      const value = raw.trim();
      if (!value) return null;
      const validated = parse(value);
      if (validated !== null) return validated;
    }
    issues[key] = error;
    return null;
  };

  const family =
    read(
      "family",
      (value) => (isFamily(value) ? value : null),
      "Choose a listed event category.",
    ) ?? "all";
  let action = read(
    "action",
    (value) => (isAction(value) ? value : null),
    "Choose a listed action.",
  );
  if (
    action &&
    family !== "all" &&
    adminAuditActions[action].family !== family
  ) {
    action = null;
    issues.action = "Choose an action that belongs to this category.";
  }

  const reference = read(
    "reference",
    sanitizeUUID,
    "Enter the full event or record ID.",
  );
  const actor = read("actor", sanitizeUUID, "Enter the full actor ID.");
  const from = read(
    "from",
    (value) => (localStart(value) ? value : null),
    "Enter a valid start date.",
  );
  const to = read(
    "to",
    (value) => (localStart(value) ? value : null),
    "Enter a valid end date.",
  );
  if (from && to && from > to) {
    issues.to = "Choose an end date on or after the start date.";
  }

  const before = read(
    "before",
    (value) => {
      const cursor = parseCursor(value);
      return cursor ? `${cursor.occurredAt}~${cursor.id}` : null;
    },
    "This page link is invalid. Return to the newest events.",
  );

  return {
    filters: { family, action, reference, actor, from, to, before },
    issues,
  };
}

const eventId = z.string().refine((value) => sanitizeUUID(value) === value);
const eventState = z
  .enum([
    "active",
    "suspended",
    "pending",
    "processing",
    "processed",
    "completed",
    "failed",
    "cancelled",
    "refunded",
    "none",
    "open",
    "investigating",
    "resolved",
    "closed",
    "approved",
    "rejected",
    "hidden",
    "kept",
    "warned",
    "restored",
  ])
  .nullable();
const subjectType = z.enum([
  "booking_payment",
  "provider_payout",
  "booking_dispute",
  "provider_verification",
  "review_report",
  "provider",
  "service_categories",
  "service_subcategories",
  "services",
  "profiles",
  "user_roles",
  "unknown",
]);
const eventSchema = z
  .object({
    id: eventId,
    occurred_at: z.string().refine(isTimestamp),
    family: z.custom<EventFamily>(
      (value) =>
        typeof value === "string" && isFamily(value) && value !== "all",
    ),
    action: z.custom<AuditAction>(
      (value) => typeof value === "string" && isAction(value),
    ),
    subject_type: subjectType,
    subject_id: eventId.nullable(),
    actor_role: z.enum(["admin", "system"]).nullable(),
    actor_id: eventId.nullable(),
    previous_status: eventState,
    new_status: eventState,
    amount: z.number().finite().positive().nullable(),
    currency: z.literal("KES").nullable(),
  })
  .refine((event) => adminAuditActions[event.action]?.family === event.family);

export type AdminAuditEvent = {
  id: string;
  occurredAt: string;
  family: EventFamily;
  action: AuditAction;
  subjectType: z.infer<typeof subjectType>;
  subjectId: string | null;
  actorRole: "admin" | "system" | null;
  actorId: string | null;
  previousStatus: z.infer<typeof eventState>;
  newStatus: z.infer<typeof eventState>;
  amount: number | null;
  currency: "KES" | null;
};

type AuditEvents = {
  data: AdminAuditEvent[];
  next: string | null;
  error: string | null;
};
const unavailable: AuditEvents = {
  data: [],
  next: null,
  error: "Couldn’t load audit events.",
};

export async function listAdminAuditEvents(
  input: AdminAuditFilters,
): Promise<AuditEvents> {
  const { filters, issues } = readAdminAuditFilters(input);
  if (Object.keys(issues).length) return unavailable;

  try {
    const { userId, error: roleError } = await requireAdmin();
    if (roleError || !userId) return unavailable;

    const start = filters.from ? localStart(filters.from) : null;
    const end = filters.to ? localStart(filters.to) : null;
    const cursor = filters.before ? parseCursor(filters.before) : null;
    const { data, error } = await createAdminClient().rpc(
      "list_admin_audit_events",
      {
        p_admin_id: userId,
        p_family: filters.family,
        p_action: filters.action ?? undefined,
        p_reference_id: filters.reference ?? undefined,
        p_actor_id: filters.actor ?? undefined,
        p_from: start?.toISOString(),
        p_until: end
          ? new Date(end.getTime() + dayMs).toISOString()
          : undefined,
        p_before_at: cursor?.occurredAt,
        p_before_id: cursor?.id,
        p_limit: pageSize + 1,
      },
    );
    if (error) {
      console.error(
        "[Admin audit] Event query failed",
        /^[A-Z0-9]{5,12}$/.test(error.code) ? error.code : "unavailable",
      );
      return unavailable;
    }

    const parsed = z
      .array(eventSchema)
      .max(pageSize + 1)
      .safeParse(data);
    if (!parsed.success) {
      console.error(
        "[Admin audit] Event response did not match the projection",
      );
      return unavailable;
    }

    const events: AdminAuditEvent[] = parsed.data
      .slice(0, pageSize)
      .map((event) => ({
        id: event.id,
        occurredAt: event.occurred_at,
        family: event.family,
        action: event.action,
        subjectType: event.subject_type,
        subjectId: event.subject_id,
        actorRole: event.actor_role,
        actorId: event.actor_id,
        previousStatus: event.previous_status,
        newStatus: event.new_status,
        amount: event.amount,
        currency: event.currency,
      }));
    const last = events.at(-1);
    return {
      data: events,
      next:
        parsed.data.length > pageSize && last
          ? `${last.occurredAt}~${last.id}`
          : null,
      error: null,
    };
  } catch {
    return unavailable;
  }
}
