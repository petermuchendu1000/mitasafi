"use client";

import { useActionState } from "react";
import controls from "../../../../rent/utilities/utilities.module.css";
import { requestDepositRefundPayout } from "./actions";
import styles from "./refunds.module.css";

export function DispatchForm({
  statement,
  authorization,
  token,
  amount,
}: {
  statement: string;
  authorization: string;
  token: string;
  amount: string;
}) {
  const [state, action, pending] = useActionState(
    requestDepositRefundPayout.bind(null, statement, authorization),
    {},
  );
  if (state.message) return <p role="status">{state.message}</p>;
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="authorizationToken" value={token} />
      <p>
        Request a {amount} payout to the confirmed M-Pesa destination. Review
        the request in Palpluss when it is ready.
      </p>
      <button className={controls.primary} disabled={pending} type="submit">
        {pending ? "Requesting…" : "Request payout"}
      </button>
      {state.error && (
        <p role="alert" className={controls.alert}>
          {state.error}
        </p>
      )}
    </form>
  );
}
