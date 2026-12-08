"use client";

import { useActionState } from "react";
import { decidePaymentPlan } from "./actions";
import styles from "./payment-plans.module.css";

export function PlanDecision({
  id,
  offered,
  label,
}: {
  id: string;
  offered: boolean;
  label: string;
}) {
  const [state, submit, pending] = useActionState(
    decidePaymentPlan.bind(null, id),
    {},
  );
  return (
    <>
      {offered && !state.decision && (
        <div
          className={styles.decision}
          role="group"
          aria-label={`Respond to the ${label} payment plan`}
        >
          <form action={submit}>
            <input type="hidden" name="decision" value="accept" />
            <button className={styles.primary} type="submit" disabled={pending}>
              Accept plan
            </button>
          </form>
          <form action={submit}>
            <input type="hidden" name="decision" value="decline" />
            <button
              className={styles.secondary}
              type="submit"
              disabled={pending}
            >
              Decline
            </button>
          </form>
        </div>
      )}
      <div className={styles.feedback} aria-live="polite" aria-atomic="true">
        {pending && <p>Saving your response…</p>}
        {state.error && !pending && (
          <p className={styles.error} role="alert">
            {state.error}
          </p>
        )}
        {state.decision === "accepted" && !pending && <p>Plan accepted.</p>}
        {state.decision === "declined" && !pending && <p>Plan declined.</p>}
      </div>
    </>
  );
}
