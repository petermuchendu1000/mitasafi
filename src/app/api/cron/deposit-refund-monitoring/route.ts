import { z } from "zod";
import { applyDepositRefundEvidence } from "@/lib/payments/apply-deposit-refund-evidence";
import {
  refundEvidenceAmount,
  refundEvidenceId,
  refundEvidenceReceipt,
} from "@/lib/payments/deposit-refund-evidence";
import { getDepositRefundMonitoringAccounts } from "@/lib/payments/deposit-refund-monitoring-config";
import { discoverPalplussDepositRefund } from "@/lib/payments/palpluss-deposit-refund-discovery";
import { verifyPalplussDepositRefund } from "@/lib/payments/palpluss-deposit-refund-evidence";
import { verifyPalplussDepositRefundReturn } from "@/lib/payments/palpluss-deposit-refund-return";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const maxDuration = 45;
export const runtime = "nodejs";

const limit = 2;
const claims = z.object({
  checks: z
    .array(
      z
        .object({
          authorization_id: refundEvidenceId,
          statement_id: refundEvidenceId,
          claim_token: refundEvidenceId,
          reference: z.string().max(39),
          amount: refundEvidenceAmount,
          authorized_at: z.string().datetime({ offset: true }),
          original_receipt: refundEvidenceReceipt.nullable(),
          transaction_id: refundEvidenceId.nullable(),
        })
        .refine(
          (check) =>
            check.reference === `DF-${check.authorization_id}` &&
            Boolean(check.original_receipt) === Boolean(check.transaction_id),
        ),
    )
    .max(limit),
});
type Check = z.infer<typeof claims>["checks"][number];
type Account = NonNullable<
  ReturnType<typeof getDepositRefundMonitoringAccounts>
>[number];
const scheduledObservation = z.enum([
  "not_found",
  "pending",
  "reconciled",
  "review",
  "unavailable",
]);
type Observation = z.infer<typeof scheduledObservation> | "returned";
type CheckResult = { observation: Observation; failed: boolean };
const finished = z.object({
  outcome: z.literal("finished"),
  provider_observation: scheduledObservation,
});
const returnClosure = z.object({
  outcome: z.enum(["closed", "duplicate", "review"]),
});

async function inspect(
  admin: ReturnType<typeof createAdminClient>,
  account: Account,
  check: Check,
): Promise<Observation> {
  const discovered = await discoverPalplussDepositRefund({
    ...account,
    reference: check.reference,
    amount: check.amount,
    ...(check.transaction_id && { transactionId: check.transaction_id }),
  });
  if (discovered.state !== "terminal") return discovered.state;
  if (discovered.status === "SUCCESS" && check.original_receipt)
    return "reconciled";
  if (
    discovered.status === "REVERSED" &&
    discovered.returnCandidate &&
    !check.original_receipt
  ) {
    const proof = await verifyPalplussDepositRefundReturn({
      ...account,
      authorizationId: check.authorization_id,
      transactionId: discovered.transactionId,
      reference: check.reference,
      amount: check.amount,
      authorizedAt: check.authorized_at,
    });
    if (!proof) return "review";

    const response = await admin
      .rpc("close_returned_lease_deposit_refund_attempt", {
        p_merchant_id: proof.merchantId,
        p_authorization_id: proof.authorizationId,
        p_claim_token: check.claim_token,
        p_transaction_id: proof.transactionId,
        p_reference: proof.reference,
        p_amount: proof.amount,
        p_currency: proof.currency,
        p_phone: proof.phone,
        p_debit_id: proof.debitId,
        p_debit_at: proof.debitAt,
        p_credit_id: proof.creditId,
        p_credit_at: proof.creditAt,
        p_reversed_at: proof.reversedAt,
        p_created_at: proof.createdAt,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    const closure = returnClosure.safeParse(response.data);
    if (response.error || !closure.success) return "unavailable";
    return closure.data.outcome === "review" ? "review" : "returned";
  }
  // A terminal provider result alone cannot update a ledger. Treat it as a
  // live observation until the separate merchant principal entry is present.
  const evidence = await verifyPalplussDepositRefund({
    apiKey: account.apiKey,
    evidenceRequest: {
      authorizationId: check.authorization_id,
      merchantId: account.merchantId,
      transactionId: discovered.transactionId,
      status: discovered.status,
      ...(check.original_receipt && {
        originalReceipt: check.original_receipt,
      }),
    },
  });
  if (!evidence) return discovered.status === "SUCCESS" ? "pending" : "review";
  const outcome = await applyDepositRefundEvidence(evidence);
  if (
    outcome === "confirmed" ||
    (outcome === "duplicate" && discovered.status === "SUCCESS")
  )
    return "reconciled";
  return "review";
}

async function checkMerchant(account: Account) {
  const admin = createAdminClient();
  const response = await admin
    .rpc("claim_lease_deposit_refund_checks", {
      p_merchant_id: account.merchantId,
      p_limit: limit,
    })
    .abortSignal(AbortSignal.timeout(4_000));
  const batch = claims.safeParse(response.data);
  if (response.error || !batch.success) throw new Error("Claim unavailable");
  return Promise.all(
    batch.data.checks.map(async (check): Promise<CheckResult> => {
      let observation: Observation;
      try {
        observation = await inspect(admin, account, check);
      } catch {
        observation = "unavailable";
      }
      // The return procedure stores its proof and ends this claim atomically.
      if (observation === "returned") return { observation, failed: false };
      try {
        const saved = await admin
          .rpc("finish_lease_deposit_refund_check", {
            p_merchant_id: account.merchantId,
            p_authorization_id: check.authorization_id,
            p_claim_token: check.claim_token,
            p_outcome: observation,
          })
          .abortSignal(AbortSignal.timeout(5_000));
        const parsed = finished.safeParse(saved.data);
        if (!saved.error && parsed.success)
          return {
            observation: parsed.data.provider_observation,
            failed: observation === "unavailable",
          };
      } catch {
        // An unacknowledged claim expires and can be polled again.
      }
      return { observation: "unavailable", failed: true };
    }),
  );
}

function json(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized)
    return json({ success: false }, 401);
  const accounts = getDepositRefundMonitoringAccounts();
  if (!accounts)
    return json({ success: false, code: "monitoring_unavailable" }, 503);
  const results = await Promise.allSettled(accounts.map(checkMerchant));
  const outcomes: Record<Observation, number> = {
    not_found: 0,
    pending: 0,
    reconciled: 0,
    review: 0,
    unavailable: 0,
    returned: 0,
  };
  let failedAccounts = 0;
  let failedChecks = 0;
  for (const result of results) {
    if (result.status === "rejected") failedAccounts++;
    else {
      for (const check of result.value) {
        outcomes[check.observation]++;
        if (check.failed) failedChecks++;
      }
    }
  }
  const success = !failedAccounts && !failedChecks;
  return json(
    {
      success,
      accounts: accounts.length,
      failedAccounts,
      failedChecks,
      outcomes,
    },
    success ? 200 : 503,
  );
}
