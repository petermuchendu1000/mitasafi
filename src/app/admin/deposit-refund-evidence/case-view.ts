import { z } from "zod";
import {
  depositRefundId,
  depositRefundNonSend,
} from "@/lib/landlord/lease-deposit-refunds";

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

const refundCaseHistoryDecision = z.enum([
  ...refundCaseDecision.options,
  "close_confirmed_non_send",
]);

export const caseDecisionLabels: Record<
  z.infer<typeof refundCaseHistoryDecision>,
  string
> = {
  follow_up: "Record follow-up",
  close_provider_handoff: "Close after provider handoff",
  close_internal_review: "Close after internal review",
  close_confirmed_non_send: "Closed request and released payout hold",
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

const refundCaseRecoveryAccount = z.object({
  merchant_id: depositRefundId,
  provider_key_id: depositRefundId,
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
  dispatch_recheck_available: z.boolean().optional(),
  dispatch_recheck_pending: z.boolean().optional(),
  dispatch_recheck_account: refundCaseRecoveryAccount.nullish(),
  dispatch_rechecked_at: date.nullish(),
  dispatch_recovery: depositRefundNonSend.nullish(),
  dispatch_release_available: z.boolean().optional(),
  dispatch_closed: z.boolean().optional(),
  count: z.number().int().nonnegative(),
  rows: z
    .array(
      z.object({
        id: depositRefundId,
        actor_id: depositRefundId,
        decision: refundCaseHistoryDecision,
        note: z.string().min(8).max(500),
        recorded_at: date,
      }),
    )
    .max(refundCasePageSize),
});

export type RefundCaseRecoveryAccount = z.infer<
  typeof refundCaseRecoveryAccount
>;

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
