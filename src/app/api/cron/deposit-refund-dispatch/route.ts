import { z } from "zod";
import {
  type DepositRefundDispatchAccount,
  getDepositRefundDispatchAccounts,
} from "@/lib/payments/deposit-refund-dispatch-config";
import {
  refundEvidenceAmount,
  refundEvidenceId,
  refundEvidencePhone,
} from "@/lib/payments/deposit-refund-evidence";
import { getDepositRefundMonitoringAccounts } from "@/lib/payments/deposit-refund-monitoring-config";
import {
  palplussRefundDispatcher,
  type PalplussApprovalNotSent,
  type PalplussDirectRefundRejection,
  type RefundDispatchResult,
} from "@/lib/payments/palpluss-deposit-refund-dispatch";
import { openPalplussDepositRefundRead } from "@/lib/payments/palpluss-deposit-refund-read";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 45;

const limit = 2;
const baseJob = z.object({
  authorization_id: refundEvidenceId,
  claim_token: refundEvidenceId,
  reference: z.string(),
  amount: refundEvidenceAmount,
  currency: z.literal("KES"),
});
const claimJob = z
  .discriminatedUnion("kind", [
    baseJob.extend({ kind: z.literal("dispatch"), provider_id: z.null() }),
    baseJob.extend({
      kind: z.literal("approval"),
      provider_id: refundEvidenceId,
    }),
    baseJob.extend({
      kind: z.literal("recheck"),
      provider_id: refundEvidenceId,
    }),
  ])
  .refine((job) => job.reference === `DF-${job.authorization_id}`);
const batch = z.object({ jobs: z.array(claimJob).max(limit) });
const begin = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("sending"),
    phone: refundEvidencePhone,
    reference: z.string(),
    amount: refundEvidenceAmount,
    currency: z.literal("KES"),
    claim_until: z.string().datetime({ offset: true }),
  }),
  z.object({ outcome: z.literal("stale") }),
  z.object({ outcome: z.literal("blocked") }),
  z.object({ outcome: z.literal("review") }),
  z.object({ outcome: z.literal("deferred") }),
]);
const finish = z.object({
  outcome: z.enum(["finished", "duplicate"]),
  state: z.enum([
    "queued",
    "pending_approval",
    "submitted",
    "review",
    "blocked",
  ]),
});
const nonSendCapture = z.object({ outcome: z.enum(["recorded", "duplicate"]) });
const recheckFinish = z.object({ outcome: z.enum(["finished", "duplicate"]) });
type Job = z.infer<typeof claimJob>;
type Result =
  | RefundDispatchResult["outcome"]
  | "non_send_evidence"
  | "rechecked"
  | "error";
type JobResult = Result | "monitor_check_failed";
type Admin = ReturnType<typeof createAdminClient>;

async function handleJob(
  admin: Admin,
  account: DepositRefundDispatchAccount,
  job: Job,
  monitorApiKey: string | undefined,
): Promise<JobResult> {
  const identity = {
    p_merchant_id: account.merchantId,
    p_provider_key_id: account.keyId,
    p_authorization_id: job.authorization_id,
    p_claim_token: job.claim_token,
  };
  async function save(result: RefundDispatchResult): Promise<Result> {
    const receipt = await admin
      .rpc("finish_lease_deposit_refund_dispatch", {
        ...identity,
        p_outcome: result.outcome,
        ...("providerId" in result && { p_provider_id: result.providerId }),
      })
      .abortSignal(AbortSignal.timeout(5_000));
    const saved = finish.safeParse(receipt.data);
    if (receipt.error || !saved.success) return "error";
    if (
      saved.data.state === "queued" ||
      (saved.data.state === "pending_approval" && result.outcome === "deferred")
    )
      return "deferred";
    return saved.data.state;
  }

  async function recordNonSend(
    proof:
      | (PalplussApprovalNotSent & { reference: string })
      | PalplussDirectRefundRejection,
  ): Promise<Result> {
    const receipt = await admin
      .rpc("record_lease_deposit_refund_non_send", {
        ...identity,
        p_evidence: proof,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    return !receipt.error && nonSendCapture.safeParse(receipt.data).success
      ? "non_send_evidence"
      : "error";
  }

  try {
    const provider = palplussRefundDispatcher(account);
    if (job.kind !== "dispatch") {
      const result = await provider.checkApproval(job.provider_id, job);
      if (result.outcome === "not_sent")
        return await recordNonSend({
          ...result.proof,
          reference: job.reference,
        });
      if (job.kind === "recheck") {
        const receipt = await admin
          .rpc("finish_lease_deposit_refund_recheck", identity)
          .abortSignal(AbortSignal.timeout(5_000));
        return !receipt.error && recheckFinish.safeParse(receipt.data).success
          ? "rechecked"
          : "error";
      }
      return await save(
        result.outcome === "blocked" ? { outcome: "review" } : result,
      );
    }

    const [preflight, monitor] = await Promise.all([
      provider.prepare(job),
      monitorApiKey ? openPalplussDepositRefundRead(monitorApiKey, fetch) : null,
    ]);
    if (preflight !== "ready") return await save({ outcome: preflight });
    if (!monitor) {
      const deferred = await save({ outcome: "deferred" });
      return deferred === "deferred" ? "monitor_check_failed" : deferred;
    }

    const authorized = await admin
      .rpc("begin_lease_deposit_refund_dispatch", identity)
      .abortSignal(AbortSignal.timeout(5_000));
    const next = begin.safeParse(authorized.data);
    if (authorized.error || !next.success || next.data.outcome === "stale")
      return "error";
    if (next.data.outcome === "blocked" || next.data.outcome === "review")
      return next.data.outcome;
    if (next.data.outcome === "deferred")
      return await save({ outcome: "deferred" });
    const payout = next.data;
    if (
      payout.reference !== job.reference ||
      payout.amount !== job.amount ||
      Date.parse(payout.claim_until) <= Date.now()
    )
      return await save({ outcome: "review" });

    const result = await provider.submit(job.authorization_id, payout);
    if (result.outcome === "not_sent") return await recordNonSend(result.proof);
    return await save(
      result.outcome === "blocked" ? { outcome: "review" } : result,
    );
  } catch {
    // A lost acknowledgement after begin leaves a durable sending claim.
    // It is classified for review when the lease expires.
    return "error";
  }
}

async function handleAccount(
  account: DepositRefundDispatchAccount,
  monitorApiKey: string | undefined,
) {
  const admin = createAdminClient();
  const response = await admin
    .rpc("claim_lease_deposit_refund_dispatch", {
      p_merchant_id: account.merchantId,
      p_provider_key_id: account.keyId,
      p_limit: limit,
    })
    .abortSignal(AbortSignal.timeout(4_000));
  const claims = batch.safeParse(response.data);
  if (response.error || !claims.success)
    throw new Error("Dispatch claims unavailable");
  return Promise.all(
    claims.data.jobs.map((job) => handleJob(admin, account, job, monitorApiKey)),
  );
}

function reply(data: object, status = 200) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized)
    return reply({ success: false }, 401);
  const accounts = getDepositRefundDispatchAccounts();
  if (!accounts.length)
    return reply({ success: false, code: "dispatch_unavailable" }, 503);
  const monitoring = getDepositRefundMonitoringAccounts();
  const results = await Promise.allSettled(
    accounts.map((account) =>
      handleAccount(
        account,
        monitoring?.find((monitor) => monitor.merchantId === account.merchantId)?.apiKey,
      ),
    ),
  );
  const outcomes: Record<Result, number> = {
    submitted: 0,
    pending_approval: 0,
    review: 0,
    blocked: 0,
    deferred: 0,
    non_send_evidence: 0,
    rechecked: 0,
    error: 0,
  };
  let failedAccounts = 0;
  let failedMonitorChecks = 0;
  for (const result of results) {
    if (result.status === "rejected") {
      failedAccounts++;
      continue;
    }
    for (const outcome of result.value) {
      if (outcome === "monitor_check_failed") {
        failedMonitorChecks++;
        outcomes.deferred++;
      } else {
        outcomes[outcome]++;
      }
    }
  }
  const success = !failedAccounts && !outcomes.error && !failedMonitorChecks;
  return reply(
    {
      success,
      accounts: accounts.length,
      failedAccounts,
      failedMonitorChecks,
      outcomes,
    },
    success ? 200 : 503,
  );
}
