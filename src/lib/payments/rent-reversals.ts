import { z } from "zod";

export const rentIssueReasons = {
  duplicate: "I paid twice",
  wrong_amount: "The amount is wrong",
  unrecognized: "I don’t recognize this payment",
  other: "Something else",
};

export const rentIssueId = z.string().uuid();
export const rentIssueReason = z.enum([
  "duplicate",
  "wrong_amount",
  "unrecognized",
  "other",
]);
export const rentIssueReference = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]{1,63}$/);
const timestamp = z.string().datetime({ offset: true });
const status = z.enum(["requested", "submitted", "closed"]);

export const rentIssue = z.object({
  attempt_id: rentIssueId,
  amount: z.number().min(1).max(10_000_000),
  currency: z.literal("KES"),
  paid_on: z.string().date(),
  can_request: z.boolean(),
  can_manage: z.boolean(),
  attempt_started_at: timestamp,
  provider_transaction_id: rentIssueId.nullish(),
  merchant_reference: z
    .string()
    .regex(/^R[0-9A-F]{11}$/)
    .nullish(),
  request: z
    .object({
      id: rentIssueId,
      reason: rentIssueReason,
      status,
      requested_at: timestamp,
      submitted_at: timestamp.nullish(),
      closed_at: timestamp.nullish(),
      case_reference: rentIssueReference.nullish(),
      history: z
        .array(
          z.object({ id: rentIssueId, action: status, created_at: timestamp }),
        )
        .max(3),
    })
    .nullable(),
});

export const rentIssueList = z.object({
  items: z.array(rentIssue).max(20),
  total: z.number().int().nonnegative(),
});

export const rentIssueStatus = {
  requested: "Reported to landlord",
  submitted: "Sent to Palpluss",
  closed: "Case closed",
};

export const rentIssuesOwnerPath = "/dashboard/landlord/reconcile/issues";

export function rentIssuePath(id: string) {
  return `/dashboard/rent/issues/${id}`;
}
