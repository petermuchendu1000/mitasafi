"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2, Wallet } from "lucide-react";
import { requestPayout } from "@/lib/services/payments";
import {
  displayPayoutPhone,
  formatPayoutAmount,
  maximumPayout,
  minimumPayout,
  payoutAmountError,
  payoutPhone,
} from "@/lib/payments/payout";
import styles from "./payout.module.css";

const activity = "/dashboard/provider/earnings?type=payout#activity";
const uncertainMessage =
  "We couldn’t confirm the request. Check your payout activity before trying again.";

export function PayoutForm({
  walletBalance,
  pendingPayouts,
  defaultPhone,
  showAutomaticTip,
}: {
  walletBalance: number | null;
  pendingPayouts: number | null;
  defaultPhone: string;
  showAutomaticTip: boolean;
}) {
  const [amount, setAmount] = useState("");
  const [phone, setPhone] = useState(defaultPhone);
  const [errors, setErrors] = useState({ amount: "", phone: "" });
  const [step, setStep] = useState<
    "details" | "review" | "submitted" | "check"
  >("details");
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState<{
    reference?: string;
    balanceAfter?: number | null;
  }>({});
  const [pending, startTransition] = useTransition();
  const heading = useRef<HTMLHeadingElement>(null);
  const amountField = useRef<HTMLInputElement>(null);
  const phoneField = useRef<HTMLInputElement>(null);
  const sending = useRef(false);
  const previous = useRef(step);
  const balance = walletBalance ?? 0;
  const limit = Math.min(balance, maximumPayout);
  const value = Number(amount);
  const number = payoutPhone(phone);
  const remaining = (Math.round(balance * 100) - Math.round(value * 100)) / 100;

  useEffect(() => {
    if (previous.current !== step) {
      previous.current = step;
      heading.current?.focus();
    }
  }, [step]);

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const amountError = amount
      ? payoutAmountError(value, balance)
      : "Enter a payout amount.";
    const phoneError = number ? "" : "Enter a valid Kenyan M-Pesa number.";
    setErrors({ amount: amountError || "", phone: phoneError });
    if (amountError) amountField.current?.focus();
    else if (phoneError) phoneField.current?.focus();
    else setStep("review");
  }

  function confirm() {
    if (sending.current || !number) return;
    sending.current = true;
    setError("");
    startTransition(async () => {
      try {
        const result = await requestPayout(value, "mpesa", number);
        if (result.success) {
          setReceipt(result);
          setStep("submitted");
        } else if (result.checkActivity) {
          setStep("check");
        } else {
          setError(result.error || "Couldn’t request a payout. Try again.");
        }
      } catch {
        setStep("check");
      } finally {
        sending.current = false;
      }
    });
  }

  if (step === "submitted" || step === "check") {
    const submitted = step === "submitted";
    return (
      <section className={styles.card} aria-labelledby="payout-result">
        {submitted && (
          <CheckCircle2
            size={24}
            className={styles.success}
            aria-hidden="true"
          />
        )}
        <h2 id="payout-result" tabIndex={-1} ref={heading}>
          {submitted ? "Payout requested" : "Check payout activity"}
        </h2>
        <p className={styles.hint}>
          {submitted
            ? "The amount is set aside for this payout. Follow its progress in Earnings."
            : uncertainMessage}
        </p>
        {submitted && (
          <dl className={styles.summary}>
            <div>
              <dt>Amount requested</dt>
              <dd>{formatPayoutAmount(value)}</dd>
            </div>
            {number && (
              <div>
                <dt>M-Pesa number</dt>
                <dd>Ending in {number.slice(-4)}</dd>
              </div>
            )}
            {receipt.reference && (
              <div>
                <dt>Request reference</dt>
                <dd>{receipt.reference}</dd>
              </div>
            )}
            {receipt.balanceAfter != null && (
              <div>
                <dt>Remaining balance</dt>
                <dd>{formatPayoutAmount(receipt.balanceAfter)}</dd>
              </div>
            )}
          </dl>
        )}
        <Link href={activity} className={styles.link}>
          View payout activity <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </section>
    );
  }

  const unavailable = walletBalance == null || pendingPayouts == null;
  const inProgress = pendingPayouts != null && pendingPayouts > 0;
  if (
    step === "details" &&
    (unavailable || inProgress || balance < minimumPayout)
  ) {
    return (
      <section className={styles.card} aria-labelledby="payout-unavailable">
        <h2 id="payout-unavailable">
          {unavailable
            ? "Payout details unavailable"
            : inProgress
              ? "A payout is in progress"
              : "Balance below the payout minimum"}
        </h2>
        <p className={styles.hint}>
          {unavailable
            ? "Check your earnings and try again."
            : inProgress
              ? "You can request another payout once this one is processed."
              : `You have ${formatPayoutAmount(balance)} available. The minimum payout is KES ${minimumPayout}.`}
        </p>
        <Link
          className={styles.link}
          href={inProgress ? activity : "/dashboard/provider/earnings"}
        >
          {inProgress ? "View payout activity" : "Back to earnings"}
        </Link>
      </section>
    );
  }

  if (step === "review") {
    return (
      <section className={styles.card} aria-labelledby="review-payout">
        <h2 id="review-payout" tabIndex={-1} ref={heading}>
          Check your payout details
        </h2>
        <dl className={styles.summary}>
          <div>
            <dt>Amount requested</dt>
            <dd>{formatPayoutAmount(value)}</dd>
          </div>
          {number && (
            <div>
              <dt>M-Pesa number</dt>
              <dd>{displayPayoutPhone(number)}</dd>
            </div>
          )}
          <div>
            <dt>Estimated remaining balance</dt>
            <dd>{formatPayoutAmount(remaining)}</dd>
          </div>
        </dl>
        <p className={styles.hint}>
          We’ll set this amount aside when you send your request.
        </p>
        {error && (
          <p role="alert" className={styles.error}>
            {error}
          </p>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.link}
            disabled={pending}
            onClick={() => {
              setError("");
              setStep("details");
            }}
          >
            Edit details
          </button>
          <button
            type="button"
            className={`${styles.primary} action-primary`}
            disabled={pending}
            onClick={confirm}
          >
            {pending ? "Submitting…" : "Confirm request"}{" "}
            <ArrowRight size={17} aria-hidden="true" />
          </button>
        </div>
      </section>
    );
  }

  return (
    <div className={styles.details}>
      <section className={styles.balance} aria-label="Available balance">
        <p>
          <Wallet size={19} aria-hidden="true" /> Available balance
        </p>
        <strong>{formatPayoutAmount(balance)}</strong>
      </section>
      <form
        className={styles.form}
        onSubmit={review}
        noValidate
        aria-labelledby="payout-details"
      >
        <h2 id="payout-details" ref={heading} tabIndex={-1}>
          Payout details
        </h2>
        <div>
          <div className={styles.labelRow}>
            <label htmlFor="payout-amount">Amount in KES</label>
            <button
              type="button"
              className={styles.link}
              onClick={() => {
                setAmount(String(limit));
                setErrors({ ...errors, amount: "" });
                amountField.current?.focus();
              }}
            >
              {limit < balance ? "Use limit" : "Use available balance"}
            </button>
          </div>
          <input
            id="payout-amount"
            ref={amountField}
            type="number"
            step="0.01"
            min={minimumPayout}
            max={limit}
            inputMode="decimal"
            value={amount}
            placeholder="e.g. 1,000"
            aria-invalid={!!errors.amount}
            aria-describedby={
              errors.amount ? "payout-amount-error" : "payout-limit"
            }
            onChange={(event) => {
              setAmount(event.target.value);
              setErrors({ ...errors, amount: "" });
            }}
          />
          <p
            id="payout-limit"
            className={styles.hint}
          >{`Minimum KES ${minimumPayout.toLocaleString("en-KE")} · Maximum ${formatPayoutAmount(limit)}`}</p>
          {errors.amount && (
            <p id="payout-amount-error" role="alert" className={styles.error}>
              {errors.amount}
            </p>
          )}
        </div>

        <div>
          <label htmlFor="payout-phone">M-Pesa number</label>
          <input
            id="payout-phone"
            ref={phoneField}
            type="tel"
            autoComplete="tel"
            value={phone}
            placeholder="e.g. 0712 345 678"
            aria-invalid={!!errors.phone}
            aria-describedby={errors.phone ? "payout-phone-error" : showAutomaticTip ? "payout-phone-tip" : undefined}
            onChange={(event) => {
              setPhone(event.target.value);
              setErrors({ ...errors, phone: "" });
            }}
          />
          {showAutomaticTip && !errors.phone && (
            <p id="payout-phone-tip" className={styles.hint}>
              Use the verified phone number on your MitaSafi account and an amount in whole shillings for automatic processing.
            </p>
          )}
          {errors.phone && (
            <p id="payout-phone-error" role="alert" className={styles.error}>
              {errors.phone}
            </p>
          )}
        </div>

        <div className={styles.actions}>
          <button type="submit" className={`${styles.primary} action-primary`}>
            Review payout <ArrowRight size={17} aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}
