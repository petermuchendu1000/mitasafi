"use client";

import { useActionState } from "react";
import { updateProviderPayoutDispatch, type PayoutDispatchAction, type PayoutReviewState } from "./actions";
import styles from "../payouts.module.css";

const initialState: PayoutReviewState = { status: "idle", message: "" };

export function PayoutDispatchForm({ id, version, mode, reloadHref }: {
  id: string;
  version: string;
  mode: PayoutDispatchAction;
  reloadHref: string;
}) {
  const [state, submit, pending] = useActionState(
    (_previous: PayoutReviewState, form: FormData) => updateProviderPayoutDispatch(id, version, mode, form),
    initialState,
  );
  const queue = mode === "queue";
  const label = { queue: "Queue M-Pesa transfer", cancel: "Cancel before sending", recheck: "Recheck with PalPluss" }[mode];

  return (
    <form action={submit} className={styles.reviewForm} aria-busy={pending}>
      {state.status !== "saved" && (
        <fieldset className={styles.reviewFields} disabled={pending || state.status === "stale"}>
          {mode !== "recheck" && <label className={styles.check}>
            <input type="checkbox" name="dispatchConfirmed" value="yes" required />
            <span>{queue
              ? "The amount and last four digits match this request. This is its first transfer."
              : "I want to stop this automatic transfer and keep the amount reserved for review."}</span>
          </label>}
          <button className={queue ? styles.primary : styles.button} type="submit">
            {pending ? "Saving…" : label}
          </button>
        </fieldset>
      )}
      {state.status !== "idle" && (
        <p className={state.status === "saved" ? styles.success : styles.error}
          role={state.status === "saved" ? "status" : "alert"}>{state.message}</p>
      )}
      {(state.status === "stale" || state.status === "saved") && (
        <a className={styles.inlineLink} href={reloadHref}>Refresh payout status</a>
      )}
    </form>
  );
}
