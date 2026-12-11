import "server-only";

import { z } from "zod";
import type { DepositRefundDispatchAccount } from "./deposit-refund-dispatch-config";
import {
  refundEvidenceAmount,
  refundEvidenceId,
  refundEvidencePhone,
} from "./deposit-refund-evidence";
import { scanPalplussRefundReference } from "./palpluss-deposit-refund-discovery";
import { readPalplussWireBody } from "./palpluss-wire";

const origin = "https://api.palpluss.com/v1";
const responseBytes = 128_000;
const keyDetails = z.object({
  id: refundEvidenceId,
  kind: z.literal("MCP"),
  mode: z.literal("live"),
  livemode: z.literal(true),
  scopes: z
    .array(z.enum(["channels:read", "transactions:read", "payouts:write"]))
    .length(3)
    .refine((scopes) => new Set(scopes).size === 3),
  policy: z.object({ approvals: z.object({ payouts: z.boolean() }) }),
});
const channel = z.object({
  id: refundEvidenceId,
  tenantId: refundEvidenceId,
  livemode: z.literal(true).optional(),
});
const envelope = z.object({
  success: z.literal(true),
  data: z.unknown(),
  livemode: z.literal(true).optional(),
});
const refusal = z.object({
  success: z.literal(false),
  error: z.object({ code: z.string() }),
  livemode: z.literal(true).optional(),
});
const directRejection = refusal
  .extend({
    requestId: refundEvidenceId,
    data: z.null().optional(),
    error: z
      .object({
        code: z.string(),
        message: z.string().min(1).max(1_000),
        details: z.object({}).strict().nullish(),
      })
      .strict(),
  })
  .strict();
const noDebit = new Map<number, string[]>([
  [400, ["INVALID_PHONE"]],
  [402, ["INSUFFICIENT_SERVICE_BALANCE"]],
  [
    403,
    [
      "KYC_NOT_VERIFIED",
      "PAYOUT_ABOVE_KEY_LIMIT",
      "PAYOUT_DAILY_TOTAL_REACHED",
      "PAYOUT_DAILY_COUNT_REACHED",
      "PAYOUT_RECIPIENT_NOT_ALLOWED",
    ],
  ],
  [409, ["INSUFFICIENT_FUNDS"]],
  [429, ["B2C_PAYOUT_COOLDOWN"]],
]);
const explicitNonExecution = new Map([
  [400, "INVALID_PHONE"],
  [402, "INSUFFICIENT_SERVICE_BALANCE"],
  [403, "KYC_NOT_VERIFIED"],
]);
const acceptance = z.object({
  status: z.literal("PENDING_APPROVAL"),
  approvalId: refundEvidenceId,
  action: z.literal("PAYOUT"),
});
const transaction = z.object({
  transactionId: refundEvidenceId,
  tenantId: refundEvidenceId,
  type: z.literal("B2C"),
  status: z.enum(["PENDING", "PROCESSING", "SUCCESS"]),
  amount: refundEvidenceAmount,
  currency: z.literal("KES"),
  reference: z.string(),
  phone: refundEvidencePhone.optional(),
  channelId: z.unknown(),
  channel_id: z.unknown(),
  livemode: z.literal(true).optional(),
});
const approval = z.object({
  id: refundEvidenceId,
  action: z.literal("PAYOUT"),
  status: z.enum([
    "PENDING_APPROVAL",
    "APPROVED",
    "EXECUTED",
    "REJECTED",
    "EXPIRED",
    "FAILED",
  ]),
  amount: refundEvidenceAmount,
  result: z.unknown(),
  executedAt: z.unknown(),
  executed_at: z.unknown(),
  livemode: z.literal(true).optional(),
});

export type RefundDispatchResult =
  | { outcome: "submitted" | "pending_approval"; providerId: string }
  | { outcome: "blocked" }
  | { outcome: "review" | "deferred" };

type RefundRequest = { reference: string; amount: number; phone?: string };

export type PalplussApprovalNotSent = {
  merchant_id: string;
  approval_id: string;
  action: "PAYOUT";
  status: "REJECTED" | "EXPIRED";
  amount: number;
  executed_at: null;
  result: null;
};

type ApprovalResult =
  | RefundDispatchResult
  | { outcome: "not_sent"; proof: PalplussApprovalNotSent };

type SubmitResult =
  | RefundDispatchResult
  | {
      outcome: "not_sent";
      proof: {
        source: "gateway_rejection";
        merchant_id: string;
        channel_id: string;
        reference: string;
        amount: number;
        status: number;
        code: string;
      };
    };

export function palplussB2cDispatcher(
  account: DepositRefundDispatchAccount,
  {
    description,
    bindChannel = false,
    callbackUrl,
  }: { description: string; bindChannel?: boolean; callbackUrl?: string },
  fetcher = fetch,
) {
  const credentials = `Basic ${Buffer.from(`${account.apiKey}:`).toString("base64")}`;
  const preflight = AbortSignal.timeout(12_000);

  async function request(path: string, payout?: { body: string; key: string }) {
    try {
      const response = await fetcher(`${origin}${path}`, {
        method: payout ? "POST" : "GET",
        headers: {
          Authorization: credentials,
          Accept: "application/json",
          ...(payout && {
            "Content-Type": "application/json",
            "Idempotency-Key": payout.key,
          }),
        },
        signal: payout ? AbortSignal.timeout(8_000) : preflight,
        cache: "no-store",
        redirect: "error",
        body: payout?.body,
      });
      const live = response.headers.get("X-PalPluss-Livemode");
      if (live !== null && live.toLowerCase() !== "true") return null;
      const raw = await readPalplussWireBody(response.body, responseBytes);
      if (!raw?.length) return null;
      const payload: unknown = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(raw),
      );
      if (response.ok) {
        const decoded = envelope.safeParse(payload);
        return decoded.success
          ? { status: response.status, data: decoded.data.data }
          : null;
      }
      const rejected = refusal.safeParse(payload);
      return payout &&
        rejected.success &&
        noDebit.get(response.status)?.includes(rejected.data.error.code)
        ? {
            status: response.status,
            rejection: rejected.data.error.code,
            explicitlyUnsent:
              bindChannel &&
              explicitNonExecution.get(response.status) ===
                rejected.data.error.code &&
              directRejection.safeParse(payload).success,
          }
        : null;
    } catch {
      return null;
    }
  }

  async function verifiedKey(requireApproval: boolean) {
    const response = await request("/api-key");
    const key = keyDetails.safeParse(response?.data);
    return (
      key.success &&
      key.data.id === account.keyId &&
      (!requireApproval || key.data.policy.approvals.payouts)
    );
  }

  async function verifyMerchant(requireApproval: boolean) {
    if (!(await verifiedKey(requireApproval))) return false;
    const response = await request(
      `/payment-wallet/channels/${account.channelId}`,
    );
    const channelDetails = channel.safeParse(response?.data);
    return (
      channelDetails.success &&
      channelDetails.data.id === account.channelId &&
      channelDetails.data.tenantId === account.merchantId
    );
  }

  function submitted(
    data: unknown,
    expected: RefundRequest,
  ): RefundDispatchResult {
    const result = transaction.safeParse(data);
    if (
      !result.success ||
      result.data.tenantId !== account.merchantId ||
      result.data.reference !== expected.reference ||
      result.data.amount !== expected.amount ||
      (bindChannel &&
        [result.data.channelId, result.data.channel_id].some(
          (value) => value != null && value !== account.channelId,
        )) ||
      (expected.phone !== undefined && result.data.phone !== expected.phone)
    )
      return { outcome: "review" };
    return { outcome: "submitted", providerId: result.data.transactionId };
  }

  async function checkApproval(
    approvalId: string,
    expected: RefundRequest,
  ): Promise<ApprovalResult> {
    if (!(await verifyMerchant(false))) return { outcome: "deferred" };
    const response = await request(`/approvals/${approvalId}`);
    if (!response) return { outcome: "deferred" };
    const result = approval.safeParse(response.data);
    if (
      !result.success ||
      result.data.id !== approvalId ||
      result.data.amount !== expected.amount
    )
      return { outcome: "review" };
    switch (result.data.status) {
      case "PENDING_APPROVAL":
      case "APPROVED":
        return { outcome: "deferred" };
      case "REJECTED":
      case "EXPIRED":
        if (
          result.data.executedAt === null &&
          result.data.executed_at == null &&
          result.data.result === null
        )
          return {
            outcome: "not_sent",
            proof: {
              merchant_id: account.merchantId,
              approval_id: approvalId,
              action: "PAYOUT",
              status: result.data.status,
              amount: expected.amount,
              executed_at: null,
              result: null,
            },
          };
        return { outcome: "blocked" };
      case "EXECUTED": {
        const nested = envelope.safeParse(result.data.result);
        return submitted(
          nested.success ? nested.data.data : result.data.result,
          expected,
        );
      }
      default:
        return { outcome: "review" };
    }
  }

  return {
    async prepare(
      expected: RefundRequest,
      earliestAt?: string,
    ): Promise<"ready" | "review" | "deferred"> {
      if (!(await verifyMerchant(true))) return "deferred";
      const scan = await scanPalplussRefundReference(
        async (path) => (await request(path))?.data,
        { ...expected, merchantId: account.merchantId },
        earliestAt,
      );
      if (scan.state === "unavailable") return "deferred";
      if (scan.state !== "not_found") return "review";
      return (await verifiedKey(true)) ? "ready" : "deferred";
    },
    async submit(
      authorizationId: string,
      payout: Required<RefundRequest>,
    ): Promise<SubmitResult> {
      const response = await request("/b2c/payouts", {
        key: authorizationId,
        body: JSON.stringify({
          amount: payout.amount,
          phone: payout.phone,
          currency: "KES",
          reference: payout.reference,
          description,
          ...(bindChannel && { channelId: account.channelId }),
          ...(callbackUrl && { callbackUrl }),
        }),
      });
      if (response?.rejection) {
        if (response.explicitlyUnsent)
          return {
            outcome: "not_sent",
            proof: {
              source: "gateway_rejection",
              merchant_id: account.merchantId,
              channel_id: account.channelId,
              reference: payout.reference,
              amount: payout.amount,
              status: response.status,
              code: response.rejection,
            },
          };
        return { outcome: "blocked" };
      }
      if (response?.status === 202) {
        const accepted = acceptance.safeParse(response.data);
        if (accepted.success)
          return {
            outcome: "pending_approval",
            providerId: accepted.data.approvalId,
          };
      }
      if (response?.status === 200) return submitted(response.data, payout);
      // A timeout, error, or malformed acknowledgement cannot prove that no
      // request was accepted. The worker never submits this reference again.
      return { outcome: "review" };
    },
    checkApproval,
    async poll(
      approvalId: string,
      expected: RefundRequest,
    ): Promise<RefundDispatchResult> {
      const result = await checkApproval(approvalId, expected);
      return result.outcome === "not_sent" ? { outcome: "blocked" } : result;
    },
  };
}

export function palplussRefundDispatcher(
  account: DepositRefundDispatchAccount,
  fetcher = fetch,
) {
  const gateway = palplussB2cDispatcher(
    account,
    { description: "Security deposit refund" },
    fetcher,
  );
  return {
    ...gateway,
    async submit(
      authorizationId: string,
      payout: Required<RefundRequest>,
    ): Promise<RefundDispatchResult> {
      const result = await gateway.submit(authorizationId, payout);
      return result.outcome === "not_sent" ? { outcome: "blocked" } : result;
    },
  };
}
