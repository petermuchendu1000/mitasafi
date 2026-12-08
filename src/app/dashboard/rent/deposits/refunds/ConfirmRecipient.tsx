"use client";

import { useActionState } from "react";
import { confirmRefundRecipient } from "./actions";
import controls from "../../utilities/utilities.module.css";
import styles from "./refunds.module.css";

export function ConfirmRecipient({
  statementId,
  token,
  refreshHref,
}: {
  statementId: string;
  token: string;
  refreshHref: string;
}) {
  const [state, confirm, pending] = useActionState(
    confirmRefundRecipient.bind(null, statementId, token),
    {},
  );

  if (state.message) return <p role="status">{state.message}</p>;
  return (
    <form action={confirm} className={styles.confirm}>
      <p className={controls.muted}>
        Use this M-Pesa number for this deposit refund.
      </p>
      {state.error && (
        <p className={controls.alert} role="alert">
          {state.error}
        </p>
      )}
      {state.refresh ? (
        <a className={controls.link} href={refreshHref}>
          Refresh details
        </a>
      ) : (
        <button type="submit" className={controls.primary} disabled={pending}>
          {pending ? "Confirming…" : "Confirm this number"}
        </button>
      )}
    </form>
  );
}
