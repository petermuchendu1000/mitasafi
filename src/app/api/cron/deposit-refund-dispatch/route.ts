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
import {
  palplussRefundDispatcher,
  type RefundDispatchResult,
} from "@/lib/payments/palpluss-deposit-refund-dispatch";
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
type Job = z.infer<typeof claimJob>;
type Result = RefundDispatchResult["outcome"] | "error";
type Admin = ReturnType<typeof createAdminClient>;

async function handleJob(
  admin: Admin,
  account: DepositRefundDispatchAccount,
  job: Job,
): Promise<Result> {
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

  try {
    const provider = palplussRefundDispatcher(account);
    if (job.kind === "approval")
      return await save(await provider.poll(job.provider_id, job));

    const preflight = await provider.prepare(job);
    if (preflight !== "ready") return await save({ outcome: preflight });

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

    return await save(await provider.submit(job.authorization_id, payout));
  } catch {
    // A lost acknowledgement after begin leaves a durable sending claim.
    // It is classified for review when the lease expires.
    return "error";
  }
}

async function handleAccount(account: DepositRefundDispatchAccount) {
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
    claims.data.jobs.map((job) => handleJob(admin, account, job)),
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
  const results = await Promise.allSettled(accounts.map(handleAccount));
  const outcomes: Record<Result, number> = {
    submitted: 0,
    pending_approval: 0,
    review: 0,
    blocked: 0,
    deferred: 0,
    error: 0,
  };
  let failedAccounts = 0;
  for (const result of results) {
    if (result.status === "rejected") failedAccounts++;
    else for (const outcome of result.value) outcomes[outcome]++;
  }
  const success = !failedAccounts && !outcomes.error;
  return reply(
    { success, accounts: accounts.length, failedAccounts, outcomes },
    success ? 200 : 503,
  );
}
