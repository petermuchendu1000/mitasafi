"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { Check, Smartphone } from "lucide-react";
import type {
  InitiatePaymentResult,
  PaymentStatusResult,
} from "@/types/payments";
import styles from "./payment.module.css";

interface PaymentFormProps {
  bookingId: string;
  amount: number;
  defaultPhone: string;
  pendingPaymentId?: string;
  previousFailure?: string;
}

const pollInterval = 3_000;
const maxPollAttempts = 60;
const terminalStatus = {
  completed: "Payment received",
  failed: "Payment wasn’t completed",
  cancelled: "Payment cancelled",
  refunded: "Payment refunded",
} as const;

type TerminalStatus = keyof typeof terminalStatus;

function normalizedPhone(phone: string) {
  return phone.replace(/[\s+\-]/g, "");
}

function isValidPhone(phone: string) {
  return /^(?:254|0)?[17]\d{8}$/.test(normalizedPhone(phone));
}

export function RefreshPaymentButton() {
  return (
    <button
      type="button"
      className={styles.secondary}
      onClick={() => window.location.reload()}
    >
      Check payment status
    </button>
  );
}

export function PaymentForm({
  bookingId,
  amount,
  defaultPhone,
  pendingPaymentId,
  previousFailure,
}: PaymentFormProps) {
  const router = useRouter();
  const routerRef = useRef(router);
  const starting = useRef(false);
  const [phone, setPhone] = useState(defaultPhone);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paymentId, setPaymentId] = useState(pendingPaymentId);
  const [isChecking, setIsChecking] = useState(Boolean(pendingPaymentId));
  const [outcome, setOutcome] = useState<TerminalStatus>();
  const [needsRefresh, setNeedsRefresh] = useState(false);

  useEffect(() => {
    routerRef.current = router;
  });

  // One polling chain per attempt. Cleanup also covers a request in flight.
  useEffect(() => {
    if (!isChecking || !paymentId) return;

    const id = paymentId;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    async function poll(attempt: number) {
      try {
        const response = await fetch(
          `/api/payments/mpesa/query?paymentId=${encodeURIComponent(id)}&poll=${attempt % 5 === 0}`,
        );
        const data: PaymentStatusResult = await response.json();
        if (cancelled) return;

        const status = data.success ? data.payment?.status : undefined;
        if (
          status === "completed" ||
          status === "failed" ||
          status === "cancelled" ||
          status === "refunded"
        ) {
          setOutcome(status);
          setError(data.payment?.failure_reason ?? null);
          setIsChecking(false);
          routerRef.current.refresh();
          return;
        }
      } catch {
        // A connection failure does not establish whether the payment settled.
      }

      if (cancelled) return;
      if (attempt + 1 >= maxPollAttempts) {
        setIsChecking(false);
        return;
      }
      timer = setTimeout(() => void poll(attempt + 1), pollInterval);
    }

    void poll(0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isChecking, paymentId]);

  async function sendPrompt(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (starting.current || paymentId || needsRefresh) return;

    if (!isValidPhone(phone)) {
      setError("Enter a Kenyan phone number, like 0712 345 678.");
      return;
    }

    setError(null);
    starting.current = true;
    setIsSubmitting(true);
    try {
      const response = await fetch("/api/payments/mpesa/initiate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bookingId,
          phoneNumber: phone,
          paymentMethod: "mpesa",
        }),
      });
      if (response.status >= 500) {
        setNeedsRefresh(true);
        return;
      }
      const data: InitiatePaymentResult = await response.json();
      if (data.success && data.paymentId) {
        setPaymentId(data.paymentId);
        setIsChecking(true);
      } else if (data.success) {
        setNeedsRefresh(true);
      } else {
        setError(
          data.error || "We couldn’t send the M-Pesa prompt. Please try again.",
        );
      }
    } catch {
      setNeedsRefresh(true);
    } finally {
      starting.current = false;
      setIsSubmitting(false);
    }
  }

  if (paymentId || needsRefresh) {
    const lastDigits = normalizedPhone(phone).slice(-3);
    const destination = /^\d{3}$/.test(lastDigits)
      ? `at the number ending in ${lastDigits}`
      : "on your phone";
    const heading = outcome
      ? terminalStatus[outcome]
      : isChecking
        ? "Check your phone"
        : needsRefresh
          ? "Check before trying again"
          : "Waiting for payment confirmation";

    return (
      <section className={styles.section} aria-labelledby="mpesa-state">
        <h2 id="mpesa-state" className={styles.withIcon} aria-live="polite">
          {outcome === "completed" ? (
            <Check size={20} aria-hidden="true" />
          ) : (
            <Smartphone size={20} aria-hidden="true" />
          )}
          {heading}
        </h2>
        {isChecking ? (
          <>
            <p className={styles.copy}>
              If you receive an M-Pesa prompt {destination}, check the amount of
              KES {amount.toLocaleString("en-KE")} before approving it.
            </p>
            <p role="status" className={styles.status}>
              Checking payment status…
            </p>
          </>
        ) : (
          <>
            <p className={styles.copy}>
              {outcome
                ? error || "Check the latest payment details for this booking."
                : needsRefresh
                  ? "We couldn’t verify whether M-Pesa received the request. Check the status before sending another prompt."
                  : "Confirmation is taking longer than expected. Check the status before sending another prompt."}
            </p>
            {paymentId && !outcome && !needsRefresh ? (
              <button
                type="button"
                className={styles.secondary}
                onClick={() => setIsChecking(true)}
              >
                Check payment status
              </button>
            ) : (
              <RefreshPaymentButton />
            )}
          </>
        )}
      </section>
    );
  }

  return (
    <section className={styles.section} aria-labelledby="mpesa-heading">
      <h2 id="mpesa-heading">Pay with M-Pesa</h2>
      <p className={styles.copy}>You’ll approve the payment on your phone.</p>
      <form className={styles.form} onSubmit={sendPrompt}>
        <label htmlFor="mpesa-phone">M-Pesa phone number</label>
        <input
          id="mpesa-phone"
          type="tel"
          inputMode="tel"
          autoComplete="tel"
          placeholder="0712 345 678"
          value={phone}
          onChange={(event) => {
            setPhone(event.target.value);
            setError(null);
          }}
          disabled={isSubmitting}
          aria-invalid={Boolean(error) && !isValidPhone(phone)}
          aria-describedby={
            error || previousFailure ? "mpesa-error" : undefined
          }
          required
        />
        {(error || previousFailure) && (
          <p id="mpesa-error" role="alert" className={styles.error}>
            {error || previousFailure}
          </p>
        )}
        <button
          type="submit"
          className={`action-primary ${styles.primary}`}
          disabled={isSubmitting}
        >
          {isSubmitting ? "Sending prompt…" : "Send M-Pesa prompt"}
        </button>
      </form>
    </section>
  );
}
