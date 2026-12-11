import { z } from "zod";
import {
  refundEvidenceAmount,
  refundEvidenceId,
  refundEvidencePhone,
  refundEvidenceReceipt,
  refundEvidenceTimestamp,
} from "@/lib/payments/deposit-refund-evidence";
import { palplussB2cDispatcher } from "@/lib/payments/palpluss-deposit-refund-dispatch";
import { openPalplussDepositRefundRead } from "@/lib/payments/palpluss-deposit-refund-read";
import {
  getProviderPayoutAccount,
  getProviderPayoutCallbackUrl,
  type ProviderPayoutAccount,
} from "@/lib/payments/provider-payout-config";
import { verifyProviderPayout } from "@/lib/payments/provider-payout-evidence";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Json } from "@/types/database";

export const runtime = "nodejs";
export const maxDuration = 45;

const limit = 2;
const reference = z
  .string()
  .startsWith("PW-")
  .refine((value) => refundEvidenceId.safeParse(value.slice(3)).success);
const job = z.object({
  kind: z.enum(["dispatch", "approval", "evidence"]),
  payout_id: refundEvidenceId,
  claim_token: refundEvidenceId,
  reference,
  amount: refundEvidenceAmount,
  currency: z.literal("KES"),
  approval_id: refundEvidenceId.nullable(),
  transaction_id: refundEvidenceId.nullable(),
  started_at: refundEvidenceTimestamp.nullable(),
  queued_at: refundEvidenceTimestamp,
});
const batch = z
  .object({ jobs: z.array(job).max(limit) })
  .refine(
    ({ jobs }) =>
      new Set(jobs.map((entry) => entry.payout_id)).size === jobs.length,
  );
const begin = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("sending"),
    phone: refundEvidencePhone,
    reference,
    amount: refundEvidenceAmount,
    currency: z.literal("KES"),
    started_at: refundEvidenceTimestamp,
    claim_until: z.string().datetime({ offset: true }),
  }),
  z.object({ outcome: z.literal("stale") }),
  z.object({ outcome: z.literal("blocked") }),
]);
const finish = z.object({
  outcome: z.enum([
    "finished",
    "duplicate",
    "stale",
    "invalid",
    "evidence_mismatch",
    "conflict",
  ]),
});
const signedReceipt = z.object({
  receipt: refundEvidenceReceipt.nullable(),
  conflict: z.boolean(),
});
type Job = z.infer<typeof job>;
type Admin = ReturnType<typeof createAdminClient>;
type ProviderResult =
  | { outcome: "deferred" | "review" }
  | { outcome: "pending_approval" | "submitted"; providerId: string }
  | { outcome: "completed" | "returned" | "not_sent"; proof: Json };
type Outcome = ProviderResult["outcome"] | "stale" | "error";

function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

async function processJob(
  admin: Admin,
  account: ProviderPayoutAccount,
  bindings: {
    p_merchant_id: string;
    p_channel_id: string;
    p_dispatch_key_id: string;
    p_read_key_id: string;
  },
  claim: Job,
  callbackUrl: string | null,
): Promise<Outcome> {
  const identity = {
    ...bindings,
    p_payout_id: claim.payout_id,
    p_claim_token: claim.claim_token,
  };

  async function save(result: ProviderResult): Promise<Outcome> {
    const response = await admin
      .rpc("finish_provider_payout_dispatch", {
        ...identity,
        p_outcome: result.outcome,
        ...("providerId" in result && { p_provider_id: result.providerId }),
        ...("proof" in result && { p_proof: result.proof }),
      })
      .abortSignal(AbortSignal.timeout(5_000));
    const status = finish.safeParse(response.data);
    if (response.error || !status.success) return "error";
    if (status.data.outcome === "stale") return "stale";
    if (
      result.outcome !== "review" &&
      (status.data.outcome === "evidence_mismatch" ||
        status.data.outcome === "conflict")
    )
      return save({ outcome: "review" });
    if (
      status.data.outcome !== "finished" &&
      status.data.outcome !== "duplicate"
    )
      return "error";
    return result.outcome;
  }

  async function inspectEvidence(): Promise<ProviderResult> {
    if (!claim.started_at) return { outcome: "review" };
    return verifyProviderPayout({
      apiKey: account.readApiKey,
      readKeyId: account.readKeyId,
      merchantId: account.merchantId,
      channelId: account.channelId,
      reference: claim.reference,
      amount: claim.amount,
      startedAt: claim.started_at,
      transactionId: claim.transaction_id,
      async getSignedReceipt(transactionId) {
        const response = await admin
          .rpc("get_provider_payout_receipt", {
            p_payout_id: claim.payout_id,
            p_merchant_id: account.merchantId,
            p_transaction_id: transactionId,
          })
          .abortSignal(AbortSignal.timeout(4_000));
        const result = signedReceipt.safeParse(response.data);
        if (response.error || !result.success)
          throw new Error("Payout receipt unavailable");
        return result.data;
      },
    });
  }

  try {
    if (claim.kind === "evidence") return await save(await inspectEvidence());

    const gateway = palplussB2cDispatcher(
      {
        merchantId: account.merchantId,
        channelId: account.channelId,
        apiKey: account.dispatchApiKey,
        keyId: account.dispatchKeyId,
      },
      {
        description: "MitaSafi service-provider withdrawal",
        bindChannel: true,
        callbackUrl: callbackUrl ?? undefined,
      },
    );

    if (claim.kind === "approval") {
      if (!claim.approval_id || claim.transaction_id || !claim.started_at)
        return await save({ outcome: "review" });
      const result = await gateway.checkApproval(claim.approval_id, claim);
      if (result.outcome === "review" || result.outcome === "blocked") {
        const evidence = await inspectEvidence();
        return await save(
          evidence.outcome === "completed" || evidence.outcome === "returned"
            ? evidence
            : { outcome: "review" },
        );
      }
      return await save(result);
    }

    if (claim.started_at || claim.approval_id || claim.transaction_id)
      return await save({ outcome: "review" });
    if (!callbackUrl || getProviderPayoutCallbackUrl() !== callbackUrl)
      return await save({ outcome: "deferred" });

    const [prepared, reader] = await Promise.all([
      gateway.prepare(claim, claim.queued_at),
      openPalplussDepositRefundRead(
        account.readApiKey,
        fetch,
        account.readKeyId,
      ),
    ]);
    if (prepared !== "ready") return await save({ outcome: prepared });
    if (!reader) return await save({ outcome: "deferred" });
    // Check again so disabling sends can stop a job that was still checking the rail.
    if (getProviderPayoutCallbackUrl() !== callbackUrl)
      return await save({ outcome: "deferred" });

    const response = await admin
      .rpc("begin_provider_payout_dispatch", identity)
      .abortSignal(AbortSignal.timeout(5_000));
    const approved = begin.safeParse(response.data);
    if (response.error || !approved.success) return "error";
    if (approved.data.outcome === "stale") return "stale";
    if (approved.data.outcome === "blocked") return "review";

    const payout = approved.data;
    if (
      payout.reference !== claim.reference ||
      payout.amount !== claim.amount ||
      Date.parse(payout.claim_until) <= Date.now() ||
      getProviderPayoutCallbackUrl() !== callbackUrl
    )
      return await save({ outcome: "review" });

    const result = await gateway.submit(claim.reference.slice(3), payout);
    return await save(
      result.outcome === "blocked" ? { outcome: "review" } : result,
    );
  } catch {
    // Beginning a send is durable. If the worker dies before saving a response,
    // that same row can only be claimed for read-only recovery.
    return "error";
  }
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized)
    return reply({ success: false }, 401);
  const account = getProviderPayoutAccount();
  if (!account)
    return reply({ success: false, code: "payout_worker_unavailable" }, 503);

  try {
    const bindings = {
      p_merchant_id: account.merchantId,
      p_channel_id: account.channelId,
      p_dispatch_key_id: account.dispatchKeyId,
      p_read_key_id: account.readKeyId,
    };
    const callbackUrl = getProviderPayoutCallbackUrl();
    const admin = createAdminClient();
    const response = await admin
      .rpc("claim_provider_payout_dispatch", {
        ...bindings,
        p_allow_dispatch: !!callbackUrl,
        p_limit: limit,
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const claims = batch.safeParse(response.data);
    if (response.error || !claims.success)
      return reply({ success: false, code: "payout_claims_unavailable" }, 503);

    const outcomes: Record<Outcome, number> = {
      pending_approval: 0,
      submitted: 0,
      completed: 0,
      returned: 0,
      not_sent: 0,
      review: 0,
      deferred: 0,
      stale: 0,
      error: 0,
    };
    const results = await Promise.all(
      claims.data.jobs.map((entry) =>
        processJob(admin, account, bindings, entry, callbackUrl),
      ),
    );
    for (const result of results) outcomes[result]++;
    const success = outcomes.error === 0;
    return reply({ success, outcomes }, success ? 200 : 503);
  } catch {
    return reply({ success: false, code: "payout_worker_unavailable" }, 503);
  }
}
