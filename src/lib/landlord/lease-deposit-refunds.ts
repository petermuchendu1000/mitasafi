import { z } from "zod";
import { moveOutId } from "./lease-move-out";

export const landlordDepositRefundPath =
  "/dashboard/landlord/rent/deposits/refunds";
export const tenantDepositRefundPath = "/dashboard/rent/deposits/refunds";
export const depositRefundId = moveOutId;
export const depositRefundToken = z.string().regex(/^[a-f0-9]{64}$/);
export const depositRefundReceiptPath = (statementId: string) =>
  `/api/payments/deposits/refunds/receipts/${statementId}`;
export const depositRefundReference = (authorizationId: string) =>
  `DF-${authorizationId}`;

const status = z.enum([
  "waiting_for_setup",
  "ready",
  "authorized",
  "paid",
  "review",
  "unsupported",
  "no_refund",
]);
const recipient = z.enum([
  "unverified",
  "not_confirmed",
  "confirmed",
  "changed",
]);
const source = z.enum(["missing", "verified", "suspended"]);
export const depositRefundNonSend = z.enum([
  "REJECTED",
  "EXPIRED",
  "GATEWAY_REJECTION",
]);
export type DepositRefundNonSend = z.infer<typeof depositRefundNonSend>;

export const depositRefundStatusLabels = {
  waiting_for_setup: "Waiting for setup",
  ready: "Ready for landlord review",
  authorized: "Refund authorized",
  paid: "Refund sent",
  review: "Needs review",
  unsupported: "Online refund unavailable",
  no_refund: "No refund due",
} satisfies Record<z.infer<typeof status>, string>;

export const depositRefundReadiness = z.object({
  statement_id: depositRefundId,
  lease_id: depositRefundId,
  unit_label: z.string().min(1).max(200),
  amount: z.number().finite().nonnegative().max(99_999_999.99),
  currency: z.string().regex(/^[A-Z]{3}$/),
  status,
  recipient,
  source,
  masked_phone: z
    .string()
    .regex(/^[+*•0-9\s-]{4,26}$/)
    .refine(
      (value) =>
        /[•*]/u.test(value) &&
        /[0-9]{4}$/.test(value) &&
        value.replace(/\D/g, "").length <= 7,
    )
    .nullable(),
  recipient_token: depositRefundToken.nullish(),
  authorization_token: depositRefundToken.nullish(),
  authorization_id: depositRefundId.nullable(),
  authorized_at: z.string().datetime({ offset: true }).nullable(),
  returned_at: z.string().datetime({ offset: true }).nullish(),
  closed_non_send: depositRefundNonSend.nullish(),
  can_confirm: z.boolean(),
  can_authorize: z.boolean(),
  can_cancel: z.boolean(),
});

export type DepositRefundReadiness = z.infer<typeof depositRefundReadiness>;

export const depositRefundOnlineMinimum = 10;

export function isSmallDepositRefund({
  status,
  amount,
  currency,
}: Pick<DepositRefundReadiness, "status" | "amount" | "currency">) {
  return (
    status === "unsupported" &&
    currency === "KES" &&
    amount > 0 &&
    amount < depositRefundOnlineMinimum
  );
}

export const depositRefundHref = (base: string, statementId: string) =>
  `${base}?${new URLSearchParams({ statement: statementId })}`;
