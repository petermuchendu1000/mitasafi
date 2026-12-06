"use client";

import { useActionState, useState } from "react";
import { reviewProviderPayout, type PayoutReviewAction, type PayoutReviewState } from "./actions";
import styles from "../payouts.module.css";

export type PayoutReviewOption = { value: PayoutReviewAction; label: string };

const emptyFields = { reason: "", evidenceReference: "", amount: "", destination: "", confirmed: false };
const idle: PayoutReviewState = { status: "idle", message: "" };

export function PayoutReviewForm({ id, version, options, reloadHref }: {
  id: string;
  version: string;
  options: PayoutReviewOption[];
  reloadHref: string;
}) {
  const [action, setAction] = useState("");
  const [fields, setFields] = useState(emptyFields);
  const [showFeedback, setShowFeedback] = useState(false);
  const [state, formAction, pending] = useActionState(async (_state: PayoutReviewState, form: FormData) => {
    const result = await reviewProviderPayout(id, version, form);
    if (result.status === "saved") {
      setAction("");
      setFields(emptyFields);
    }
    setShowFeedback(true);
    return result;
  }, idle);

  const paid = action === "record_paid";
  const noTransfer = action === "record_no_transfer";
  const evidenceRequired = paid || noTransfer;
  const inputChanged = (field: keyof typeof emptyFields, value: string | boolean) =>
    setFields((previous) => ({ ...previous, [field]: value }));

  return (
    <section className={styles.panel} aria-labelledby="payout-review-heading">
      <h2 id="payout-review-heading">Review payout</h2>
      <form action={formAction} className={styles.reviewForm} aria-busy={pending}>
        <fieldset disabled={pending || state.status === "stale"} className={styles.reviewFields}>
          <label className={styles.control}>Action
            <select required name="action" value={action} onChange={(event) => {
              setAction(event.target.value);
              setFields(emptyFields);
              setShowFeedback(false);
            }}>
              <option value="">Choose an action</option>
              {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>

          {evidenceRequired && (
            <div className={styles.evidenceFields}>
              <label className={styles.control}>{paid ? "M-Pesa receipt" : "M-Pesa case reference"}
                <input name="evidenceReference" maxLength={paid ? 10 : 40} minLength={paid ? 10 : 6}
                  required autoCapitalize="characters" autoComplete="off" spellCheck={false}
                  value={fields.evidenceReference} onChange={(event) => inputChanged("evidenceReference", event.target.value)} />
              </label>
              <label className={styles.control}>Amount (KES)
                <input name="amount" inputMode="decimal" required autoComplete="off" maxLength={15}
                  value={fields.amount} onChange={(event) => inputChanged("amount", event.target.value)} />
              </label>
              <label className={styles.control}>Last four digits of payout number
                <input name="destination" inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required autoComplete="off"
                  value={fields.destination} onChange={(event) => inputChanged("destination", event.target.value)} />
              </label>
            </div>
          )}
          {action && (
            <label className={styles.control}>Review note
              <textarea name="reason" rows={3} required maxLength={800}
                value={fields.reason} onChange={(event) => inputChanged("reason", event.target.value)} />
              <span className={styles.hint}>Use the case reference for follow-up. Keep personal details out of the note.</span>
            </label>
          )}
          {evidenceRequired && (
            <div className={styles.confirmation}>
              <label className={styles.check}>
                <input name="statementConfirmed" type="checkbox" value="yes" required
                  checked={fields.confirmed} onChange={(event) => inputChanged("confirmed", event.target.checked)} />
                <span>{paid
                  ? "I matched this completed transfer to the M-Pesa business statement."
                  : "M-Pesa confirmed that funds were never sent for this payout."}</span>
              </label>
              <p className={styles.hint}>{paid
                ? "Records an existing transfer in MitaSafi."
                : "Closes this request and returns the reserved amount to the provider’s MitaSafi wallet. Leave pending or unclear transfers open."}</p>
            </div>
          )}
          {action && <button className={styles.primary} type="submit">
            {pending ? "Saving…" : paid ? "Record paid" : noTransfer ? "Close and return funds" : "Save review"}
          </button>}
        </fieldset>
        {showFeedback && state.status !== "idle" && (
          <p className={state.status === "saved" ? styles.success : styles.error}
            role={state.status === "saved" ? "status" : "alert"}>{state.message}</p>
        )}
        {state.status === "stale" && <a className={styles.inlineLink} href={reloadHref}>Reload payout</a>}
      </form>
    </section>
  );
}
