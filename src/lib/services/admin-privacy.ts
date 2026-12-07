import "server-only";

import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";

const pageSize = 25;
const unreadableRequestDate = "0001-01-01T00:00:00+00:00";
const subjectId = z.string().uuid();
const timestamp = z
  .string()
  .max(32)
  .datetime({ offset: true })
  .refine((value) => Number.isFinite(Date.parse(value)));
const queueStatus = z.enum(["pending", "completed"]);
const recordReference = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,49}$/);
const queueRow = z.object({
  id: subjectId,
  requested_at: timestamp.nullable(),
  erased_at: timestamp.nullable(),
});

const count = z.number().int().safe().nonnegative();
const receiptCounts = z.object({
  removed: z.object({
    saved_items: count,
    search_history: count,
    notifications: count,
    personal_records: count,
  }),
  anonymised: z.object({
    account: count,
    providers: count,
    listings: count,
    inquiries: count,
    address_notes: count,
  }),
  retained: z.object({
    bookings: count,
    payments: count,
    reviews: count,
    disputes: count,
    booking_media: count,
    booked_addresses: count,
    tenant_records: count,
  }),
});

const caseRow = queueRow.extend({
  protected_admin: z.boolean(),
  preview: receiptCounts.nullable(),
  report: receiptCounts.nullable(),
  reference: recordReference.nullable(),
});

const completion = z
  .object({
    id: subjectId,
    expectedRequest: timestamp,
    confirmation: z.literal("ERASE"),
    reference: recordReference,
  })
  .refine(({ id, reference }) => reference === `PR-${id.toLowerCase()}`);
const completionOutcome = z.enum([
  "success",
  "already_completed",
  "stale",
  "protected_admin",
  "not_found",
]);

export type PrivacyQueueStatus = z.infer<typeof queueStatus>;
export type PrivacyRequestRow = z.infer<typeof queueRow>;
export type PrivacyCaseCounts = z.infer<typeof receiptCounts>;
export type PrivacyCase = z.infer<typeof caseRow>;

type ListResult =
  | {
      kind: "found";
      requests: PrivacyRequestRow[];
      next: string | null;
      observedAt: number;
    }
  | { kind: "error" | "invalid" };
type CaseResult =
  | { kind: "found"; request: PrivacyCase; observedAt: number }
  | { kind: "not_found" | "error" };

function readCursor(value: string) {
  if (typeof value !== "string" || value.length > 69) return null;
  const [date, id, extra] = value.split("~");
  if (
    extra !== undefined ||
    !timestamp.safeParse(date).success ||
    !subjectId.safeParse(id).success
  ) {
    return null;
  }
  return { date, id };
}

export async function listAdminPrivacyRequests(
  status: PrivacyQueueStatus,
  after: string | null = null,
): Promise<ListResult> {
  if (!queueStatus.safeParse(status).success) return { kind: "invalid" };
  const cursor = after === null ? null : readCursor(after);
  if (after !== null && !cursor) return { kind: "invalid" };

  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return { kind: "error" };
    const { data, error } = await createAdminClient().rpc(
      "list_admin_privacy_requests",
      {
        p_admin_id: userId,
        p_status: status,
        p_before_requested_at: cursor?.date,
        p_before_id: cursor?.id,
        p_limit: pageSize + 1,
      },
    );
    if (error) return { kind: "error" };
    const parsed = z
      .array(queueRow)
      .max(pageSize + 1)
      .safeParse(data);
    const completed = status === "completed";
    if (
      !parsed.success ||
      parsed.data.some((row) => Boolean(row.erased_at) !== completed)
    ) {
      return { kind: "error" };
    }

    const requests = parsed.data.slice(0, pageSize);
    const last = requests.at(-1);
    const sortDate = completed ? last?.erased_at : last?.requested_at;
    const next =
      parsed.data.length > pageSize && last
        ? `${sortDate ?? unreadableRequestDate}~${last.id}`
        : null;
    return { kind: "found", requests, next, observedAt: Date.now() };
  } catch {
    return { kind: "error" };
  }
}

export async function getAdminPrivacyCase(id: string): Promise<CaseResult> {
  if (!subjectId.safeParse(id).success) return { kind: "not_found" };
  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return { kind: "error" };
    const { data, error } = await createAdminClient().rpc(
      "admin_privacy_case",
      {
        p_admin_id: userId,
        p_subject_id: id,
      },
    );
    if (error) return { kind: "error" };
    if (data === null) return { kind: "not_found" };
    const parsed = caseRow.safeParse(data);
    if (!parsed.success || parsed.data.id !== id.toLowerCase()) {
      return { kind: "error" };
    }
    return { kind: "found", request: parsed.data, observedAt: Date.now() };
  } catch {
    return { kind: "error" };
  }
}

export async function completeAdminPrivacyRequest(input: {
  id: string;
  expectedRequest: string;
  confirmation: FormDataEntryValue | null;
  reference: FormDataEntryValue | null;
}) {
  const checked = completion.safeParse(input);
  if (!checked.success) return "invalid" as const;
  try {
    const { userId, error: authError } = await requireAdmin();
    if (authError || !userId) return "denied" as const;
    const { id, expectedRequest, confirmation, reference } = checked.data;
    const { data, error } = await createAdminClient().rpc(
      "complete_admin_privacy_request",
      {
        p_admin_id: userId,
        p_subject_id: id,
        p_expected_request: expectedRequest,
        p_confirmation: confirmation,
        p_reference: reference,
      },
    );
    if (error?.code === "42501") return "denied" as const;
    if (error) return "error" as const;
    const outcome = completionOutcome.safeParse(data);
    if (outcome.success) return outcome.data;
  } catch {
    return "error" as const;
  }
  return "error" as const;
}
