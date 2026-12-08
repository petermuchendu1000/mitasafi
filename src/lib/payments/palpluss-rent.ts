import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  findPalplussTransaction,
  getPalplussTransaction,
  initiatePalplussStk,
  PalplussApiError,
  type PalplussCollectionConfig,
  type PalplussStkTransaction,
} from "./palpluss";

const uuid = z.string().uuid();
const civilDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const billRow = z.object({
  id: uuid,
  period_year: z.number().int().min(2000),
  period_month: z.number().int().min(1).max(12),
  amount: z.number().finite().nonnegative(),
  paid: z.number().finite().nonnegative(),
  credit_applied: z.number().finite().nonnegative().optional(),
  balance: z.number().finite().nonnegative(),
  due_on: civilDate,
  grace_ends_on: civilDate,
  currency: z.string().regex(/^[A-Z]{3}$/),
});
const row = z.object({
  outcome: z.string().optional(),
  attempt_id: uuid.nullish(),
  id: uuid.nullish(),
  merchant_reference: z.string().nullish(),
  channel_id: uuid.nullish(),
  provider_transaction_id: uuid.nullish(),
  receipt: z.string().nullish(),
  status: z.string().nullish(),
  amount: z.number().nullish(),
  attempt_amount: z.number().nullish(),
  currency: z.string().nullish(),
  period_year: z.number().int().nullish(),
  period_month: z.number().int().nullish(),
  attempt_period_year: z.number().int().nullish(),
  attempt_period_month: z.number().int().nullish(),
  phone: z.string().nullish(),
  bill_id: uuid.nullish(),
  requested_amount: z.number().nullish(),
  allow_partial_payment: z.boolean().optional(),
  plan: z
    .object({
      id: uuid,
      amount: z.number().finite().min(1).max(10_000_000),
      due_on: civilDate,
    })
    .nullish(),
  billing_enabled: z.boolean().optional(),
  billing_starts_on: civilDate.nullish(),
  bills: z.array(billRow).optional(),
  credit_balances: z
    .array(
      z.object({
        currency: z.string().regex(/^[A-Z]{3}$/),
        available: z.number().finite().nonnegative(),
        held: z.number().finite().nonnegative().optional(),
      }),
    )
    .optional(),
  unavailable_reason: z.string().nullish(),
});
type AttemptRow = z.infer<typeof row>;
type PublicStatus =
  | "starting"
  | "pending"
  | "confirmed"
  | "failed"
  | "cancelled"
  | "expired"
  | "review";

const visibleStatus: Record<string, PublicStatus> = {
  initiating: "starting",
  pending: "pending",
  processing: "pending",
  paid: "confirmed",
  failed: "failed",
  cancelled: "cancelled",
  expired: "expired",
  review: "review",
};

function period(year?: number | null, month?: number | null) {
  return year && month && month >= 1 && month <= 12
    ? `${year}-${String(month).padStart(2, "0")}`
    : null;
}

function presentBilling(value: AttemptRow) {
  return value.billing_starts_on
    ? {
        startsOn: value.billing_starts_on,
        active: value.billing_enabled === true,
        selectedPeriod: period(value.period_year, value.period_month),
        ...(value.credit_balances && { creditBalances: value.credit_balances }),
        bills: (value.bills ?? []).map((bill) => ({
          id: bill.id,
          period: `${bill.period_year}-${String(bill.period_month).padStart(2, "0")}`,
          amount: bill.amount,
          paid: bill.paid,
          ...(bill.credit_applied !== undefined && {
            creditApplied: bill.credit_applied,
          }),
          balance: bill.balance,
          dueOn: bill.due_on,
          graceEndsOn: bill.grace_ends_on,
          currency: bill.currency,
        })),
      }
    : null;
}

function present(leaseId: string, value: AttemptRow, enabled: boolean) {
  const month = period(value.period_year, value.period_month);
  const attemptMonth = period(
    value.attempt_period_year ?? value.period_year,
    value.attempt_period_month ?? value.period_month,
  );
  const id = value.attempt_id ?? value.id;
  const status = value.status ? visibleStatus[value.status] : null;
  const billing = presentBilling(value);
  const attemptAmount = value.attempt_amount ?? value.amount;
  const hasQuote =
    enabled &&
    value.outcome === "available" &&
    Boolean(value.channel_id) &&
    month &&
    value.currency === "KES" &&
    typeof value.amount === "number" &&
    value.amount >= 1;
  return {
    success: true as const,
    ...(billing && { billing }),
    quote: hasQuote
      ? {
          leaseId,
          period: month,
          amount: value.amount!,
          currency: "KES" as const,
          ...(value.bill_id && {
            billId: value.bill_id,
            allowPartialPayment: value.allow_partial_payment === true,
            ...(value.plan && {
              plan: {
                id: value.plan.id,
                amount: value.plan.amount,
                dueOn: value.plan.due_on,
              },
            }),
          }),
        }
      : null,
    attempt:
      id && status && attemptMonth && typeof attemptAmount === "number"
        ? {
            id,
            status,
            amount: attemptAmount,
            period: attemptMonth,
            receipt: value.receipt ?? null,
          }
        : null,
    unavailableReason: hasQuote
      ? undefined
      : value.outcome === "already_paid"
        ? billing?.active
          ? "This rent bill is paid."
          : "This month’s rent is paid."
        : value.unavailable_reason === "lease_dates_changed"
          ? "The lease dates changed after this bill was issued. Ask your landlord to review it."
          : billing?.active && billing.bills.length === 0
            ? "There are no rent bills yet."
            : !enabled
              ? "Online rent payments are temporarily unavailable."
              : value.outcome === "unsupported_amount"
                ? "This rent balance is outside the online payment limits."
                : "Online payments are not ready for this lease.",
  };
}

async function checkout(
  actor: string,
  leaseId: string,
  selectedPeriod?: string,
) {
  const [year, month] = selectedPeriod?.split("-").map(Number) ?? [];
  const { data, error } = await createAdminClient().rpc(
    "get_tenant_rent_bill_checkout",
    {
      p_actor_id: actor,
      p_lease_id: leaseId,
      ...(year && month ? { p_period_year: year, p_period_month: month } : {}),
    },
  );
  const parsed = row.safeParse(data);
  if (error || !parsed.success) return null;
  return parsed.data;
}

export async function readTenantRentBilling(actor: string, leaseId: string) {
  const value = await checkout(actor, leaseId);
  return value ? { billing: presentBilling(value) } : null;
}

export async function applyRentPalplussTransaction(
  transaction: PalplussStkTransaction,
  signedReceipt?: string | null,
) {
  if (!transaction.reference || !/^R[0-9A-F]{11}$/.test(transaction.reference))
    return "unmatched";
  const { data, error } = await createAdminClient()
    .rpc("apply_tenant_rent_payment", {
      p_provider_transaction_id: transaction.id,
      p_merchant_reference: transaction.reference,
      p_status: transaction.status,
      p_amount: transaction.amount,
      p_currency: transaction.currency,
      p_receipt: transaction.receipt ?? signedReceipt ?? null,
      p_occurred_at: transaction.updatedAt,
      p_channel_id: transaction.channelId,
    })
    .abortSignal(AbortSignal.timeout(2_600));
  const verdict = row.safeParse(data);
  if (error || !verdict.success || !verdict.data.outcome) return "unavailable";
  return verdict.data.outcome === "unavailable"
    ? "unmatched"
    : verdict.data.outcome;
}

function isSimulationReceipt(
  config: PalplussCollectionConfig,
  transaction: PalplussStkTransaction,
) {
  return (
    config.mode === "live" &&
    transaction.status === "SUCCESS" &&
    /^TEST/i.test(transaction.receipt?.trim() ?? "")
  );
}

async function poll(config: PalplussCollectionConfig, attempt: AttemptRow) {
  const reference = attempt.merchant_reference;
  const channelId = attempt.channel_id;
  if (!reference || !channelId) return false;
  const transaction = attempt.provider_transaction_id
    ? await getPalplussTransaction(config, attempt.provider_transaction_id)
    : await findPalplussTransaction(config, reference, channelId);
  if (
    !transaction ||
    isSimulationReceipt(config, transaction) ||
    transaction.reference !== reference ||
    transaction.amount !== attempt.attempt_amount ||
    (transaction.channelId && transaction.channelId !== channelId) ||
    (attempt.phone && attempt.phone !== transaction.phone)
  )
    return false;
  const id = attempt.attempt_id ?? attempt.id;
  if (
    !attempt.provider_transaction_id &&
    transaction.channelId === channelId &&
    id
  ) {
    await createAdminClient().rpc("bind_tenant_rent_payment", {
      p_attempt_id: id,
      p_provider_transaction_id: transaction.id,
      p_merchant_reference: reference,
      p_channel_id: channelId,
      p_amount: transaction.amount,
      p_currency: transaction.currency,
    });
  }
  const outcome = await applyRentPalplussTransaction(transaction);
  return ["posted", "linked", "already_paid", "updated", "review"].includes(
    outcome,
  );
}

export async function readRentCheckout(
  actor: string,
  leaseId: string,
  config: PalplussCollectionConfig | null,
  selectedPeriod?: string,
) {
  const current = await checkout(actor, leaseId, selectedPeriod);
  if (!current) return null;
  if (
    config &&
    current.status &&
    ["initiating", "pending", "processing", "review"].includes(current.status)
  ) {
    try {
      const { data } = await createAdminClient().rpc(
        "claim_tenant_rent_payment_poll",
        { p_actor_id: actor, p_lease_id: leaseId },
      );
      const claimed = row.safeParse(data);
      if (
        claimed.success &&
        claimed.data.outcome === "claimed" &&
        (await poll(config, claimed.data))
      ) {
        return present(
          leaseId,
          (await checkout(actor, leaseId, selectedPeriod)) ?? current,
          true,
        );
      }
    } catch {
      // The ledger stays in its last known state when provider lookup is unavailable.
    }
  }
  return present(leaseId, current, config !== null);
}

export async function startRentCheckout(
  actor: string,
  leaseId: string,
  year: number,
  month: number,
  amount: number,
  phone: string,
  config: PalplussCollectionConfig,
  bill?: { billId: string; expectedBalance: number; planId?: string },
) {
  const admin = createAdminClient();
  const base = {
    p_actor_id: actor,
    p_lease_id: leaseId,
    p_period_year: year,
    p_period_month: month,
    p_phone: phone,
  };
  const billArgs = bill
    ? {
        ...base,
        p_bill_id: bill.billId,
        p_expected_balance: bill.expectedBalance,
        p_amount: amount,
      }
    : null;
  const { data, error } = await (billArgs
    ? bill?.planId
      ? admin.rpc("prepare_tenant_rent_plan_payment", {
          ...billArgs,
          p_plan_id: bill.planId,
        })
      : admin.rpc("prepare_tenant_rent_bill_payment", billArgs)
    : admin.rpc("prepare_tenant_rent_payment", {
        ...base,
        p_expected_amount: amount,
      }));
  const prepared = row.safeParse(data);
  if (error || !prepared.success) return null;
  const current = prepared.data;
  if (!["created", "existing", "already_paid"].includes(current.outcome ?? ""))
    return current.outcome ?? "unavailable";
  const attempt = current.attempt_id ?? current.id;
  if (current.outcome === "created") {
    const reservedAmount = bill
      ? (current.requested_amount ?? current.attempt_amount)
      : current.amount;
    if (
      !attempt ||
      !current.channel_id ||
      !current.merchant_reference ||
      reservedAmount !== amount
    )
      return null;
    try {
      const response = await initiatePalplussStk(config, {
        phone: current.phone ?? phone,
        amount: reservedAmount,
        reference: current.merchant_reference,
        description: "Rent payment",
        channelId: current.channel_id,
        idempotencyKey: attempt,
      });
      if (isSimulationReceipt(config, response)) throw new PalplussApiError();
      const { data: binding, error: bindError } = await admin.rpc(
        "bind_tenant_rent_payment",
        {
          p_attempt_id: attempt,
          p_provider_transaction_id: response.id,
          p_merchant_reference: current.merchant_reference,
          p_channel_id: current.channel_id,
          p_amount: reservedAmount,
          p_currency: "KES",
        },
      );
      if (
        !bindError &&
        row.safeParse(binding).data?.outcome === "bound" &&
        response.status !== "PENDING"
      )
        await applyRentPalplussTransaction(response);
    } catch (error) {
      if (error instanceof PalplussApiError && error.definitive) {
        await admin.rpc("fail_tenant_rent_payment_start", {
          p_attempt_id: attempt,
        });
      }
    }
  }
  const fresh = await checkout(
    actor,
    leaseId,
    period(year, month) ?? undefined,
  );
  return fresh ? present(leaseId, fresh, true) : null;
}

export async function recoverPalplussRent(config: PalplussCollectionConfig) {
  const { data, error } = await createAdminClient().rpc(
    "claim_due_tenant_rent_payment_polls",
    { p_limit: 10 },
  );
  const claimed = z.array(row).max(10).safeParse(data);
  if (error || !claimed.success) return null;
  const results = await Promise.allSettled(
    claimed.data.map((attempt) => poll(config, attempt)),
  );
  return {
    checked: results.length,
    reconciled: results.filter(
      (result) => result.status === "fulfilled" && result.value,
    ).length,
  };
}
