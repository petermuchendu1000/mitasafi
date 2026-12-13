import "server-only";

import { z } from "zod";
import { contactTopics } from "@/lib/contact/message";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  contactReference,
  contactReviewOutcome,
  contactReviewPageSize,
  type ContactReviewState,
  contactReviewTime,
  parseContactReviewCursor,
} from "./contact-review-view";

const queueRecord = z.object({
  submission_id: contactReference,
  topic: z.enum(contactTopics),
  accepted_at: contactReviewTime,
  attempt_count: z.number().int().nonnegative(),
  review_outcome: contactReviewOutcome.nullable(),
  reviewed_at: contactReviewTime.nullable(),
});
const caseRecord = queueRecord
  .extend({
    status: z.enum(["queued", "sending", "sent", "failed"]),
    available_at: contactReviewTime.nullable(),
    sent_at: contactReviewTime.nullable(),
    reviewed_by: contactReference.nullable(),
    name: z.string().nullable(),
    email: z.string().nullable(),
    message: z.string().nullable(),
  })
  .refine(({ status, name, email, message }) =>
    status === "failed"
      ? name !== null && email !== null && message !== null
      : name === null && email === null && message === null,
  );
const reviewResult = z.object({
  status: z.enum(["saved", "unchanged", "changed", "unavailable", "invalid"]),
});

export async function listContactReviews(
  state: ContactReviewState,
  after: unknown,
) {
  const { userId } = await requireAdmin();
  if (!userId) return { kind: "denied" } as const;

  const cursor = parseContactReviewCursor(after);
  try {
    const result = await createAdminClient()
      .rpc("list_public_contact_support_review", {
        p_admin_id: userId,
        p_state: state,
        p_limit: contactReviewPageSize + 1,
        ...(cursor && { p_after_at: cursor.at, p_after_id: cursor.id }),
      })
      .abortSignal(AbortSignal.timeout(6_000));
    const parsed = z
      .array(queueRecord)
      .max(contactReviewPageSize + 1)
      .safeParse(result.data);
    if (result.error || !parsed.success)
      return { kind: "unavailable" } as const;

    const rows = parsed.data.slice(0, contactReviewPageSize);
    const last = rows.at(-1);
    const next =
      last && parsed.data.length > contactReviewPageSize
        ? `${last.accepted_at}|${last.submission_id}`
        : null;
    return { kind: "found", rows, next, paged: cursor !== null } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}

export async function getContactReview(id: string) {
  const { userId } = await requireAdmin();
  if (!userId) return { kind: "denied" } as const;
  if (!contactReference.safeParse(id).success)
    return { kind: "missing" } as const;

  try {
    const { data, error } = await createAdminClient()
      .rpc("get_public_contact_support_review", {
        p_admin_id: userId,
        p_submission_id: id,
      })
      .abortSignal(AbortSignal.timeout(6_000))
      .maybeSingle();
    if (error) return { kind: "unavailable" } as const;
    if (data === null) return { kind: "missing" } as const;
    const parsed = caseRecord.safeParse(data);
    if (!parsed.success || parsed.data.submission_id !== id)
      return { kind: "unavailable" } as const;
    return { kind: "found", contact: parsed.data } as const;
  } catch {
    return { kind: "unavailable" } as const;
  }
}

export async function recordContactReview(input: {
  id: string;
  expected: ContactReviewState;
  outcome: z.infer<typeof contactReviewOutcome>;
}) {
  const { userId } = await requireAdmin();
  if (!userId) return "denied";

  try {
    const { data, error } = await createAdminClient()
      .rpc("record_public_contact_support_review", {
        p_admin_id: userId,
        p_submission_id: input.id,
        p_expected_state: input.expected,
        p_outcome: input.outcome,
      })
      .abortSignal(AbortSignal.timeout(6_000));
    const parsed = reviewResult.safeParse(data);
    return error || !parsed.success ? "error" : parsed.data.status;
  } catch {
    return "error";
  }
}
