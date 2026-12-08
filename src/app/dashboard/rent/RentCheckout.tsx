"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Smartphone } from "lucide-react";
import { z } from "zod";
import { rentBillAmounts } from "@/lib/landlord/rent-billing";
import { tenantRentPaymentPlansPath } from "@/lib/landlord/rent-payment-plans";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "./rent-display";
import styles from "./rent-checkout.module.css";

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const maxMpesaPayment = 10_000_000;
const bill = z.object({
  id: z.string(),
  period,
  amount: z.number().nonnegative(),
  paid: z.number().nonnegative(),
  creditApplied: z.number().nonnegative().optional(),
  balance: z.number().nonnegative(),
  dueOn: date,
  graceEndsOn: date,
  currency: z.string().regex(/^[A-Z]{3}$/),
});
const rentState = z.object({
  success: z.literal(true),
  quote: z
    .object({
      leaseId: z.string(),
      period,
      amount: z.number().positive(),
      currency: z.literal("KES"),
      billId: z.string().uuid().optional(),
      allowPartialPayment: z.boolean().optional(),
      plan: z
        .object({
          id: z.string().uuid(),
          amount: z.number().min(1).max(maxMpesaPayment),
          dueOn: z.string().date(),
        })
        .nullish(),
    })
    .nullable(),
  attempt: z
    .object({
      id: z.string(),
      status: z.enum([
        "starting",
        "pending",
        "confirmed",
        "failed",
        "cancelled",
        "expired",
        "review",
      ]),
      amount: z.number().positive(),
      period,
      receipt: z.string().nullable(),
    })
    .nullable(),
  billing: z
    .object({
      startsOn: date,
      active: z.boolean(),
      selectedPeriod: period.nullable(),
      bills: z.array(bill),
      creditBalances: z
        .array(
          z.object({
            currency: z.string().regex(/^[A-Z]{3}$/),
            available: z.number().nonnegative(),
            held: z.number().nonnegative().optional(),
          }),
        )
        .optional(),
    })
    .optional(),
  unavailableReason: z.string().optional(),
});

type RentState = z.infer<typeof rentState>;
type RentQuote = NonNullable<RentState["quote"]>;
type RentAttempt = NonNullable<RentState["attempt"]>;
type RentSubmission = Pick<
  RentQuote,
  "leaseId" | "period" | "billId" | "amount"
> & {
  phoneNumber: string;
  expectedBalance?: number;
  planId?: string;
};

const pollInterval = 4_000;
const maxPolls = 30;
const requestTimeout = 12_000;
const endpoint = "/api/payments/rent";

const uncertainPrompt =
  "We couldn’t tell whether the prompt was sent. Check payment status before trying again.";

const attemptLabels = {
  starting: "Preparing your payment",
  pending: "Check your phone",
  confirmed: "Rent payment received",
  failed: "Payment didn’t go through",
  cancelled: "Payment cancelled",
  expired: "Payment prompt expired",
  review: "Payment under review",
} satisfies Record<RentAttempt["status"], string>;

function isPending(attempt: RentState["attempt"]): boolean {
  return attempt?.status === "starting" || attempt?.status === "pending";
}

function isBlocked(attempt: RentState["attempt"]): boolean {
  return isPending(attempt) || attempt?.status === "review";
}

function normalizePhone(value: string): string | null {
  const digits = value.trim().replace(/[ ()-]/g, "");
  const match = /^(?:\+?254|0)?([17]\d{8})$/.exec(digits);
  return match ? `254${match[1]}` : null;
}

function partialAmount(value: string, balance: number) {
  const text = value.trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text))
    return { issue: "Enter an amount such as 2500 or 2500.50." };
  const amount = Number(text);
  if (amount < 1) return { issue: "Enter at least KES 1." };
  if (amount > maxMpesaPayment)
    return { issue: `Enter ${formatRentAmount(maxMpesaPayment)} or less.` };
  if (Math.round(balance * 100) - Math.round(amount * 100) < 100)
    return {
      issue:
        balance <= maxMpesaPayment
          ? "Leave at least KES 1 on the bill, or choose Pay in full."
          : "Leave at least KES 1 on the bill.",
    };
  return { amount };
}

async function requestState(
  leaseId: string,
  controller: AbortController,
  selectedPeriod?: string,
  submission?: RentSubmission,
): Promise<RentState> {
  const timeout = setTimeout(() => controller.abort(), requestTimeout);
  const params = new URLSearchParams({ leaseId });
  if (selectedPeriod) params.set("period", selectedPeriod);
  try {
    const response = await fetch(
      submission ? endpoint : `${endpoint}?${params}`,
      {
        cache: "no-store",
        signal: controller.signal,
        ...(submission
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(submission),
            }
          : {}),
      },
    );
    const body: unknown = await response.json();
    if (!response.ok) {
      if (submission && response.status >= 400 && response.status < 500) {
        const rejection = z
          .object({ error: z.string().min(1).max(240) })
          .safeParse(body);
        if (rejection.success)
          throw new RentSubmissionError(rejection.data.error);
      }
      throw new Error("Rent payment request failed");
    }
    const parsed = rentState.safeParse(body);
    if (
      !parsed.success ||
      (parsed.data.quote &&
        (parsed.data.quote.leaseId !== leaseId ||
          Boolean(
            selectedPeriod && parsed.data.quote.period !== selectedPeriod,
          )))
    ) {
      throw new Error("Invalid rent payment response");
    }
    return parsed.data;
  } finally {
    clearTimeout(timeout);
  }
}

class RentSubmissionError extends Error {}

export function RentCheckout({
  leaseId,
  defaultPhone,
  onViewPayments,
  initialPeriod,
}: {
  leaseId: string;
  defaultPhone: string;
  onViewPayments: () => void;
  initialPeriod?: string;
}) {
  const { refresh } = useRouter();
  const [state, setState] = useState<RentState | null>(null);
  const [phone, setPhone] = useState(defaultPhone);
  const [expanded, setExpanded] = useState(false);
  const [invalidPhone, setInvalidPhone] = useState(false);
  const [choosePart, setChoosePart] = useState(false);
  const [chooseFull, setChooseFull] = useState(false);
  const [partAmount, setPartAmount] = useState("");
  const [partIssue, setPartIssue] = useState<string>();
  const [checking, setChecking] = useState(true);
  const [pollCycle, setPollCycle] = useState(0);
  const [issue, setIssue] = useState<string | null>(null);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [sending, setSending] = useState(false);
  const [selection, setSelection] = useState(initialPeriod);
  const submitted = useRef<AbortController | null>(null);
  const submittedPeriod = useRef<string | undefined>(undefined);
  const confirmedAttempt = useRef<string | null>(null);
  const pendingAttempt = useRef(false);

  const receive = useCallback(
    (next: RentState) => {
      pendingAttempt.current = isPending(next.attempt);
      if (next.attempt && isBlocked(next.attempt))
        submittedPeriod.current ??= next.attempt.period;
      setState(next);
      if (
        next.attempt?.status === "confirmed" &&
        confirmedAttempt.current !== next.attempt.id
      ) {
        confirmedAttempt.current = next.attempt.id;
        refresh();
      }
    },
    [refresh],
  );

  useEffect(() => {
    let active = true;
    let pending = pendingAttempt.current;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let request: AbortController | undefined;

    async function check(step: number) {
      try {
        request = new AbortController();
        const next = await requestState(
          leaseId,
          request,
          selection ?? submittedPeriod.current,
        );
        if (!active) return;
        receive(next);
        setIssue(null);
        setNeedsCheck(false);
        pending = isPending(next.attempt);
      } catch {
        if (!active) return;
        if (!pending || step + 1 >= maxPolls) {
          setIssue("Couldn’t check your payment status. Try checking again.");
          setNeedsCheck(true);
        }
      }
      if (active && pending && step + 1 < maxPolls) {
        timer = setTimeout(() => void check(step + 1), pollInterval);
      } else if (active) {
        setChecking(false);
      }
    }

    void check(0);
    return () => {
      active = false;
      clearTimeout(timer);
      request?.abort();
    };
  }, [leaseId, pollCycle, receive, selection]);

  useEffect(
    () => () => {
      const request = submitted.current;
      submitted.current = null;
      request?.abort();
    },
    [],
  );

  function checkStatus() {
    setIssue(null);
    setChecking(true);
    setPollCycle((cycle) => cycle + 1);
  }

  function resetAmountChoice() {
    setChoosePart(false);
    setChooseFull(false);
    setPartAmount("");
    setPartIssue(undefined);
  }

  function selectBill(nextPeriod: string) {
    if (nextPeriod === (selection ?? state?.billing?.selectedPeriod)) return;
    submittedPeriod.current = undefined;
    setSelection(nextPeriod);
    setIssue(null);
    setInvalidPhone(false);
    setExpanded(false);
    resetAmountChoice();
    setChecking(true);
  }

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!quote || !mayPay || submitted.current) return;

    let amount = payInstallment && plan ? plan.amount : quote.amount;
    if (payPart) {
      const part = partialAmount(partAmount, quote.amount);
      if (part.amount === undefined) {
        setPartIssue(part.issue);
        document.getElementById("rent-payment-part")?.focus();
        return;
      }
      amount = part.amount;
    }

    const phoneNumber = normalizePhone(phone);
    if (!phoneNumber) {
      setInvalidPhone(true);
      document.getElementById("rent-payment-phone")?.focus();
      return;
    }

    const controller = new AbortController();
    submitted.current = controller;
    submittedPeriod.current = quote.period;
    setIssue(null);
    setSending(true);
    try {
      const next = await requestState(leaseId, controller, quote.period, {
        leaseId: quote.leaseId,
        period: quote.period,
        amount,
        phoneNumber,
        ...(quote.billId && {
          billId: quote.billId,
          expectedBalance: quote.amount,
        }),
        ...(payInstallment && plan && { planId: plan.id }),
      });
      if (submitted.current !== controller) return;
      receive(next);
      setExpanded(false);
      resetAmountChoice();
      if (isPending(next.attempt)) checkStatus();
      else if (!next.attempt && next.quote) {
        setIssue(uncertainPrompt);
        setNeedsCheck(true);
      }
    } catch (error) {
      if (submitted.current !== controller) return;
      setExpanded(false);
      resetAmountChoice();
      setIssue(
        error instanceof RentSubmissionError ? error.message : uncertainPrompt,
      );
      setNeedsCheck(true);
    } finally {
      if (submitted.current === controller) {
        submitted.current = null;
        setSending(false);
      }
    }
  }

  const quote = state?.quote ?? null;
  const billing = state?.billing?.active ? state.billing : null;
  const selectedBill = billing?.bills.find(
    (option) => option.period === (selection ?? billing.selectedPeriod),
  );
  const billAmounts =
    selectedBill &&
    rentBillAmounts(
      selectedBill.amount,
      selectedBill.paid,
      selectedBill.creditApplied,
    );
  const lastAttempt = state?.attempt ?? null;
  const attempt =
    lastAttempt &&
    (!billing ||
      isBlocked(lastAttempt) ||
      !selectedBill ||
      lastAttempt.period === selectedBill.period)
      ? lastAttempt
      : null;
  const plan =
    quote?.billId && quote.plan && quote.plan.amount <= quote.amount
      ? quote.plan
      : null;
  const canPayPart = Boolean(
    !plan && quote?.billId && quote.allowPartialPayment && quote.amount >= 2,
  );
  const canPayFull = Boolean(quote && quote.amount <= maxMpesaPayment);
  const payInstallment = Boolean(
    plan && (!chooseFull || !canPayFull || plan.amount === quote?.amount),
  );
  const payPart = canPayPart && (choosePart || !canPayFull);
  const mayPay =
    !checking &&
    !needsCheck &&
    !isBlocked(attempt) &&
    quote &&
    (Boolean(plan) || canPayPart || canPayFull) &&
    (!billing ||
      (selectedBill?.period === quote.period &&
        (!quote.billId || selectedBill.id === quote.billId)));
  const failed =
    attempt && ["failed", "cancelled", "expired"].includes(attempt.status);

  return (
    <section className={styles.panel} aria-labelledby="rent-payment-heading">
      <h2 className={styles.heading} id="rent-payment-heading">
        {attempt?.status === "confirmed" ? (
          <Check aria-hidden="true" />
        ) : (
          <Smartphone aria-hidden="true" />
        )}
        {billing ? "Rent bills" : "Pay rent with M-Pesa"}
      </h2>

      {billing && billing.bills.length > 0 && (
        <div className={styles.bills}>
          {billing.bills.length > 1 ? (
            <div className={styles.billSelect}>
              <label htmlFor="rent-bill">Rent bill</label>
              <select
                id="rent-bill"
                value={selectedBill?.period ?? ""}
                disabled={sending || isBlocked(attempt) || needsCheck}
                onChange={(event) => selectBill(event.target.value)}
              >
                {!selectedBill && (
                  <option value="" disabled>
                    Choose a month
                  </option>
                )}
                {billing.bills.map((option) => (
                  <option key={option.id} value={option.period}>
                    {formatRentMonth(option.period)} ·{" "}
                    {option.balance > 0
                      ? formatRentAmount(option.balance, option.currency)
                      : "Paid"}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            selectedBill && (
              <p className={styles.state}>
                {formatRentMonth(selectedBill.period)}
              </p>
            )
          )}
          {selectedBill && billAmounts && (
            <dl className={styles.billAmounts}>
              <div>
                <dt>Due date</dt>
                <dd>{formatRentDate(selectedBill.dueOn)}</dd>
              </div>
              <div>
                <dt>Total rent</dt>
                <dd>
                  {formatRentAmount(selectedBill.amount, selectedBill.currency)}
                </dd>
              </div>
              <div>
                <dt>Paid toward rent</dt>
                <dd>
                  {formatRentAmount(
                    billAmounts.paidTowardRent,
                    selectedBill.currency,
                  )}
                </dd>
              </div>
              {billAmounts.creditApplied > 0 && (
                <div>
                  <dt>Credit applied</dt>
                  <dd>
                    {formatRentAmount(
                      billAmounts.creditApplied,
                      selectedBill.currency,
                    )}
                  </dd>
                </div>
              )}
              <div>
                <dt>Still to pay</dt>
                <dd>
                  {formatRentAmount(
                    selectedBill.balance,
                    selectedBill.currency,
                  )}
                </dd>
              </div>
              {billAmounts.overpayment > 0 && (
                <div>
                  <dt>Overpayment recorded</dt>
                  <dd>
                    {formatRentAmount(
                      billAmounts.overpayment,
                      selectedBill.currency,
                    )}
                  </dd>
                </div>
              )}
            </dl>
          )}
          {billing.creditBalances?.map(({ currency, available, held }) =>
            available > 0 || (held ?? 0) > 0 ? (
              <div key={currency} className={styles.copy}>
                {available > 0 && (
                  <p>
                    Credit available {formatRentAmount(available, currency)}
                  </p>
                )}
                {!!held && (
                  <p>Credit under review {formatRentAmount(held, currency)}</p>
                )}
              </div>
            ) : null,
          )}
        </div>
      )}

      {attempt && (
        <div className={styles.details} aria-live="polite">
          <p className={styles.state}>
            {attempt.status === "pending" && !checking
              ? "Waiting for payment confirmation"
              : attemptLabels[attempt.status]}
          </p>
          <p className={styles.copy}>
            {formatRentAmount(attempt.amount)} ·{" "}
            {formatRentMonth(attempt.period)}
          </p>
          {attempt.receipt && (
            <p className={styles.copy}>
              Receipt <strong>{attempt.receipt}</strong>
            </p>
          )}
          {attempt.status === "pending" && (
            <p className={styles.copy}>
              Confirm the amount in the M-Pesa prompt before approving it on
              your phone.
            </p>
          )}
          {attempt.status === "review" && (
            <p className={styles.copy}>
              We’re checking this payment. If you were charged, keep your M-Pesa
              receipt.
            </p>
          )}
        </div>
      )}

      {checking && (
        <p className={styles.copy} role="status">
          {attempt ? "Checking payment status…" : "Checking rent balance…"}
        </p>
      )}
      {issue && (
        <p className={styles.alert} role="alert">
          {issue}
        </p>
      )}
      {!checking && (needsCheck || isBlocked(attempt)) && (
        <button
          className={styles.secondary}
          type="button"
          onClick={checkStatus}
        >
          Check payment status
        </button>
      )}
      {!checking &&
        !needsCheck &&
        !attempt &&
        !quote &&
        (!selectedBill || selectedBill.balance > 0) && (
          <p className={styles.copy}>
            {selectedBill && selectedBill.currency !== "KES"
              ? "Online rent payments are available for KES bills."
              : state?.unavailableReason ||
                "There’s no rent payment due for this month."}
          </p>
        )}
      {attempt?.status === "confirmed" && (
        <div className={styles.actions}>
          {attempt.receipt && (
            <a
              className={styles.secondary}
              href={`${endpoint}/receipts/${encodeURIComponent(attempt.id)}`}
            >
              View receipt
            </a>
          )}
          <button
            className={styles.secondary}
            type="button"
            onClick={onViewPayments}
          >
            View payment history
          </button>
        </div>
      )}

      {mayPay && (
        <div className={styles.details}>
          {plan && quote.billId && (
            <div>
              <p className={styles.state}>
                Next installment {formatRentAmount(plan.amount)}
              </p>
              <p className={styles.copy}>
                Scheduled for {formatRentDate(plan.dueOn)}
              </p>
              <a
                className={styles.secondary}
                href={`${tenantRentPaymentPlansPath}?${new URLSearchParams({ bill: quote.billId })}`}
              >
                View payment plan
              </a>
            </div>
          )}
          {!billing && (
            <dl className={styles.quote}>
              <div>
                <dt>Rent month</dt>
                <dd>{formatRentMonth(quote.period)}</dd>
              </div>
              <div>
                <dt>Amount to pay</dt>
                <dd>{formatRentAmount(quote.amount)}</dd>
              </div>
            </dl>
          )}
          {!expanded ? (
            <button
              className={styles.primary}
              type="button"
              onClick={() => {
                resetAmountChoice();
                setExpanded(true);
              }}
            >
              {failed ? "Try again with M-Pesa" : "Pay by M-Pesa"}
            </button>
          ) : (
            <form className={styles.form} onSubmit={send}>
              {plan && canPayFull && plan.amount < quote.amount && (
                <fieldset className={styles.amountOptions}>
                  <legend>Amount to pay</legend>
                  <label>
                    <input
                      type="radio"
                      name="rent-payment-amount-mode"
                      checked={payInstallment}
                      disabled={sending}
                      onChange={() => setChooseFull(false)}
                    />
                    Installment {formatRentAmount(plan.amount)}
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="rent-payment-amount-mode"
                      checked={!payInstallment}
                      disabled={sending}
                      onChange={() => setChooseFull(true)}
                    />
                    Pay in full {formatRentAmount(quote.amount)}
                  </label>
                </fieldset>
              )}
              {canPayPart && canPayFull && (
                <fieldset className={styles.amountOptions}>
                  <legend>Amount to pay</legend>
                  <label>
                    <input
                      type="radio"
                      name="rent-payment-amount-mode"
                      checked={!choosePart}
                      disabled={sending}
                      onChange={() => {
                        setChoosePart(false);
                        setPartIssue(undefined);
                      }}
                    />
                    Pay in full
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="rent-payment-amount-mode"
                      checked={choosePart}
                      disabled={sending}
                      onChange={() => setChoosePart(true)}
                    />
                    Pay part now
                  </label>
                </fieldset>
              )}
              {payPart && (
                <>
                  <label htmlFor="rent-payment-part">Amount in KES</label>
                  <input
                    id="rent-payment-part"
                    inputMode="decimal"
                    maxLength={13}
                    value={partAmount}
                    readOnly={sending}
                    aria-invalid={Boolean(partIssue) || undefined}
                    aria-describedby={
                      partIssue
                        ? "rent-payment-part-hint rent-payment-part-error"
                        : "rent-payment-part-hint"
                    }
                    onChange={(event) => {
                      setPartAmount(event.target.value);
                      setPartIssue(undefined);
                    }}
                  />
                  <p className={styles.copy} id="rent-payment-part-hint">
                    {canPayFull
                      ? "Leave at least KES 1 on the bill."
                      : `You can pay up to ${formatRentAmount(maxMpesaPayment)} at a time.`}
                  </p>
                  {partIssue && (
                    <p
                      id="rent-payment-part-error"
                      role="alert"
                      className={styles.alert}
                    >
                      {partIssue}
                    </p>
                  )}
                </>
              )}
              <label htmlFor="rent-payment-phone">M-Pesa phone number</label>
              <input
                id="rent-payment-phone"
                type="tel"
                autoComplete="tel"
                maxLength={24}
                placeholder="0712 345 678"
                value={phone}
                readOnly={sending}
                aria-invalid={invalidPhone || undefined}
                aria-describedby={
                  invalidPhone
                    ? "rent-payment-phone-error rent-payment-phone-hint"
                    : "rent-payment-phone-hint"
                }
                onChange={(event) => {
                  setPhone(event.target.value);
                  setInvalidPhone(false);
                }}
              />
              {invalidPhone && (
                <p
                  id="rent-payment-phone-error"
                  className={styles.alert}
                  role="alert"
                >
                  Enter a Kenyan M-Pesa number, such as 0712 345 678.
                </p>
              )}
              <p className={styles.copy} id="rent-payment-phone-hint">
                Enter your PIN only in the M-Pesa prompt on your phone.
              </p>
              <div className={styles.actions}>
                <button
                  className={styles.primary}
                  type="submit"
                  disabled={sending}
                >
                  {sending ? "Sending prompt…" : "Send M-Pesa prompt"}
                </button>
                <button
                  className={styles.secondary}
                  type="button"
                  disabled={sending}
                  onClick={() => setExpanded(false)}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
