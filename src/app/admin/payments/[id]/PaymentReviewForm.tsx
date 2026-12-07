"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import {
  checkPaymentWithMpesa,
  reconcilePayment,
  type PaymentReviewState,
} from "./actions";
import styles from "./payment-case.module.css";

export type PaymentDecision =
  | "record_settlement"
  | "attach_receipt"
  | "sync_booking"
  | "dismiss_no_charge"
  | "flag_for_review"
  | "add_note";
const initial: PaymentReviewState = { status: "idle", message: "" };
const labels: Record<PaymentDecision, string> = {
  record_settlement: "Record a matched payment",
  attach_receipt: "Link a confirmed receipt",
  sync_booking: "Repair booking payment status",
  dismiss_no_charge: "Record no charge",
  flag_for_review: "Flag for follow-up",
  add_note: "Add a review note",
};
const help: Record<PaymentDecision, string> = {
  record_settlement:
    "Match the receipt, amount, account reference and payer in the M-Pesa business statement.",
  attach_receipt:
    "Match the statement receipt to the payment already recorded for this booking.",
  sync_booking:
    "Use the provider credit already recorded to reconcile the booking.",
  dismiss_no_charge:
    "Check the statement and verify that this attempt did not debit the customer.",
  flag_for_review:
    "Keep this attempt in Needs review while you check the evidence.",
  add_note:
    "Capture what you checked and whether the case needs more evidence.",
};
const dateTime = new Intl.DateTimeFormat("en-KE", {
  timeZone: "Africa/Nairobi",
  dateStyle: "medium",
  timeStyle: "short",
});

function Feedback({ state }: { state: PaymentReviewState }) {
  const element = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.message) element.current?.focus();
  }, [state]);
  return state.message ? (
    <p
      className={styles.feedback}
      role={state.status === "error" ? "alert" : "status"}
      tabIndex={-1}
      ref={element}
    >
      {state.message}
      {state.checkedAt && (
        <>
          {" "}
          Checked{" "}
          <time dateTime={state.checkedAt}>
            {dateTime.format(new Date(state.checkedAt))} EAT
          </time>
          .
        </>
      )}
    </p>
  ) : null;
}

export function ReloadPayment({ children }: { children: string }) {
  return (
    <button
      type="button"
      className={styles.secondary}
      onClick={() => window.location.reload()}
    >
      {children}
    </button>
  );
}

export function PaymentStatusCheck({
  id,
  version,
  gateway = "M-Pesa",
}: {
  id: string;
  version: string;
  gateway?: "M-Pesa" | "PalPluss";
}) {
  const [state, check, pending] = useActionState(
    checkPaymentWithMpesa.bind(null, id, version),
    initial,
  );
  return (
    <form action={check} className={styles.form} aria-busy={pending}>
      <p>Check the result of this checkout from {gateway}.</p>
      <Feedback state={state} />
      {state.status === "stale" ? (
        <ReloadPayment>Reload payment</ReloadPayment>
      ) : (
        <button className={styles.secondary} type="submit" disabled={pending}>
          {pending ? "Checking…" : `Check with ${gateway}`}
        </button>
      )}
    </form>
  );
}

export function PaymentReviewForm({
  id,
  version,
  options,
}: {
  id: string;
  version: string;
  options: PaymentDecision[];
}) {
  const [decision, setDecision] = useState<PaymentDecision | "">("");
  const [receipt, setReceipt] = useState("");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [state, save, pending] = useActionState(
    reconcilePayment.bind(null, id, version),
    initial,
  );
  const requiresReceipt =
    decision === "record_settlement" || decision === "attach_receipt";
  const usesStatement = requiresReceipt || decision === "dismiss_no_charge";
  const needsReload = state.status === "saved" || state.status === "stale";

  return (
    <form action={save} className={styles.form} aria-busy={pending}>
      <fieldset disabled={pending || needsReload}>
        <legend className={styles.legend}>Action</legend>
        <select
          name="paymentAction"
          aria-label="Review action"
          value={decision}
          required
          onChange={(event) => {
            setDecision(event.target.value as typeof decision);
            setConfirmed(false);
          }}
        >
          <option value="" disabled>
            Choose an action
          </option>
          {options.map((option) => (
            <option key={option} value={option}>
              {labels[option]}
            </option>
          ))}
        </select>
        {decision && <p className={styles.hint}>{help[decision]}</p>}
        {requiresReceipt && (
          <div className={styles.statementFields}>
            <label>
              M-Pesa receipt
              <input
                name="receipt"
                required
                autoCapitalize="characters"
                autoComplete="off"
                maxLength={10}
                pattern="[A-Za-z0-9]{10}"
                value={receipt}
                onChange={(event) => setReceipt(event.target.value)}
              />
            </label>
            <label>
              Statement amount in KES
              <input
                name="amount"
                required
                inputMode="decimal"
                maxLength={13}
                pattern="[0-9]{1,10}([.][0-9]{1,2})?"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            </label>
          </div>
        )}
        {decision && (
          <label>
            Internal review note
            <textarea
              name="reason"
              rows={3}
              required
              maxLength={1000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        )}
        {usesStatement && (
          <label className={styles.confirmation}>
            <input
              type="checkbox"
              name="evidenceConfirmed"
              value="yes"
              required
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            {requiresReceipt
              ? "I checked the M-Pesa business statement and matched this payment to the booking."
              : "I checked the M-Pesa business statement and confirmed this attempt made no charge."}
          </label>
        )}
      </fieldset>
      <Feedback state={state} />
      {needsReload ? (
        <ReloadPayment>Reload payment</ReloadPayment>
      ) : (
        <button
          className={styles.primary}
          type="submit"
          disabled={pending || !decision}
        >
          {pending ? "Saving…" : decision ? labels[decision] : "Save review"}
        </button>
      )}
    </form>
  );
}
