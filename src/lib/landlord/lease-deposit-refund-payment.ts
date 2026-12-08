import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  depositRefundId,
  depositRefundReference,
} from "./lease-deposit-refunds";

const payment = z
  .object({
    statement_id: depositRefundId,
    lease_id: depositRefundId,
    unit_label: z.string().min(1).max(200),
    authorization_id: depositRefundId,
    status: z.enum(["confirmed", "review"]),
    amount: z.number().finite().min(10).max(99_999_999.99),
    currency: z.literal("KES"),
    receipt: z
      .string()
      .regex(/^(?=.*[A-Z])[A-Z0-9]{10}$/)
      .nullable(),
    paid_on: z.string().date().nullable(),
    reference: z.string().max(40),
  })
  .refine(
    (entry) =>
      entry.reference === depositRefundReference(entry.authorization_id) &&
      Boolean(entry.receipt) === Boolean(entry.paid_on) &&
      (entry.status === "review" || Boolean(entry.receipt)),
  );

export type DepositRefundPayment = z.infer<typeof payment>;

export async function readDepositRefundPayment({
  actor,
  side,
  statementId,
}: {
  actor: string;
  side: "landlord" | "tenant";
  statementId: string;
}) {
  try {
    const response = await createAdminClient()
      .rpc("get_lease_deposit_refund_evidence", {
        p_actor_id: actor,
        p_side: side,
        p_statement_id: statementId,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    if (response.error) return { state: "unavailable" } as const;
    if (response.data === null) return { state: "missing" } as const;
    const parsed = payment.safeParse(response.data);
    if (parsed.success && parsed.data.statement_id === statementId)
      return { state: "ready", data: parsed.data } as const;
  } catch {
    return { state: "unavailable" } as const;
  }
  return { state: "unavailable" } as const;
}
