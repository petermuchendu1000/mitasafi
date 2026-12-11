import { z } from "zod";
import { depositRefundId } from "@/lib/landlord/lease-deposit-refunds";

export const refundEvidencePath = "/admin/deposit-refund-evidence";
export const refundCasePageSize = 25;
export const refundCaseFilter = z.enum(["open", "closed", "all"]);
export type RefundCaseFilter = z.infer<typeof refundCaseFilter>;

export function refundCaseHref(authorizationId: string) {
  return `${refundEvidencePath}/cases/${authorizationId}`;
}

const date = z.string().datetime({ offset: true });
const revision = z.string().regex(/^[a-f0-9]{32}$/);
const caseState = z.enum(["open", "follow_up", "closed", "reopened"]);

export const caseStateLabels: Record<z.infer<typeof caseState>, string> = {
  open: "Open",
  follow_up: "Follow-up recorded",
  closed: "Closed",
  reopened: "Reopened",
};

export const refundCaseDecision = z.enum([
  "follow_up",
  "close_provider_handoff",
  "close_internal_review",
]);

export const caseDecisionLabels: Record<
  z.infer<typeof refundCaseDecision>,
  string
> = {
  follow_up: "Record follow-up",
  close_provider_handoff: "Close after provider handoff",
  close_internal_review: "Close after internal review",
};

const caseFields = z.object({
  authorization_id: depositRefundId,
  statement_id: depositRefundId,
  reference: z.string().max(39),
  amount: z.number().finite().min(10),
  currency: z.literal("KES"),
  state: caseState,
  observed_at: date,
});

const referenceMatches = (row: z.infer<typeof caseFields>) =>
  row.reference === `DF-${row.authorization_id}`;

export const refundCaseList = z.object({
  count: z.number().int().nonnegative(),
  rows: z.array(caseFields.refine(referenceMatches)).max(refundCasePageSize),
});

export const refundCaseDetail = z.object({
  case: caseFields
    .extend({
      revision,
      evidence_count: z.number().int().nonnegative(),
      monitoring_review: z.boolean(),
      dispatch_review_at: date.nullable(),
      last_action_id: depositRefundId.nullable(),
    })
    .refine(referenceMatches),
  count: z.number().int().nonnegative(),
  rows: z
    .array(
      z.object({
        id: depositRefundId,
        actor_id: depositRefundId,
        decision: refundCaseDecision,
        note: z.string().min(8).max(500),
        recorded_at: date,
      }),
    )
    .max(refundCasePageSize),
});

export const refundCaseActionTarget = z.object({
  authorizationId: depositRefundId,
  statementId: depositRefundId,
  revision,
  lastActionId: depositRefundId.nullable(),
  requestId: depositRefundId,
});

export type RefundCaseActionTarget = z.infer<typeof refundCaseActionTarget>;
export type RefundCaseActionState = {
  error?: string;
  success?: string;
  refresh?: boolean;
};
