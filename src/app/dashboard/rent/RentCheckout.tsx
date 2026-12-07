"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Smartphone } from "lucide-react";
import { z } from "zod";
import { formatRentAmount, formatRentMonth } from "./rent-display";
import styles from "./rent-checkout.module.css";

const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const rentState = z.object({
  success: z.literal(true),
  quote: z
    .object({
      leaseId: z.string(),
      period,
      amount: z.number().positive(),
      currency: z.literal("KES"),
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
  unavailableReason: z.string().optional(),
});

type RentState = z.infer<typeof rentState>;
type RentQuote = NonNullable<RentState["quote"]>;
type RentAttempt = NonNullable<RentState["attempt"]>;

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

async function requestState(
  leaseId: string,
  controller: AbortController,
  submission?: RentQuote & { phoneNumber: string },
): Promise<RentState> {
  const timeout = setTimeout(() => controller.abort(), requestTimeout);
  try {
    const response = await fetch(
      submission ? endpoint : `${endpoint}?${new URLSearchParams({ leaseId })}`,
      {
        cache: "no-store",
        signal: controller.signal,
        ...(submission
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                leaseId: submission.leaseId,
                period: submission.period,
                amount: submission.amount,
                phoneNumber: submission.phoneNumber,
              }),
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
      (parsed.data.quote && parsed.data.quote.leaseId !== leaseId)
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
}: {
  leaseId: string;
  defaultPhone: string;
  onViewPayments: () => void;
}) {
  const { refresh } = useRouter();
  const [state, setState] = useState<RentState | null>(null);
  const [phone, setPhone] = useState(defaultPhone);
  const [expanded, setExpanded] = useState(false);
  const [invalidPhone, setInvalidPhone] = useState(false);
  const [checking, setChecking] = useState(true);
  const [pollCycle, setPollCycle] = useState(0);
  const [issue, setIssue] = useState<string | null>(null);
  const [needsCheck, setNeedsCheck] = useState(false);
  const [sending, setSending] = useState(false);
  const submitted = useRef<AbortController | null>(null);
  const confirmedAttempt = useRef<string | null>(null);
  const pendingAttempt = useRef(false);

  const receive = useCallback(
    (next: RentState) => {
      pendingAttempt.current = isPending(next.attempt);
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
        const next = await requestState(leaseId, request);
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
  }, [leaseId, pollCycle, receive]);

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

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const quote = state?.quote;
    if (
      !quote ||
      checking ||
      needsCheck ||
      submitted.current ||
      isBlocked(state?.attempt ?? null)
    )
      return;

    const phoneNumber = normalizePhone(phone);
    if (!phoneNumber) {
      setInvalidPhone(true);
      return;
    }

    const controller = new AbortController();
    submitted.current = controller;
    setIssue(null);
    setSending(true);
    try {
      const next = await requestState(leaseId, controller, {
        ...quote,
        phoneNumber,
      });
      if (submitted.current !== controller) return;
      receive(next);
      setExpanded(false);
      if (isPending(next.attempt)) checkStatus();
      else if (!next.attempt && next.quote) {
        setIssue(uncertainPrompt);
        setNeedsCheck(true);
      }
    } catch (error) {
      if (submitted.current !== controller) return;
      setExpanded(false);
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

  const attempt = state?.attempt ?? null;
  const quote = state?.quote ?? null;
  const mayPay = !checking && !needsCheck && !isBlocked(attempt) && quote;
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
        Pay rent with M-Pesa
      </h2>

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
      {!checking && !needsCheck && !attempt && !quote && (
        <p className={styles.copy}>
          {state?.unavailableReason ||
            "There’s no rent payment due for this month."}
        </p>
      )}
      {attempt?.status === "confirmed" && (
        <button
          className={styles.secondary}
          type="button"
          onClick={onViewPayments}
        >
          View payment history
        </button>
      )}

      {mayPay && (
        <div className={styles.details}>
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
          {!expanded ? (
            <button
              className={styles.primary}
              type="button"
              onClick={() => setExpanded(true)}
            >
              {failed ? "Try again with M-Pesa" : "Pay by M-Pesa"}
            </button>
          ) : (
            <form className={styles.form} onSubmit={send}>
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
