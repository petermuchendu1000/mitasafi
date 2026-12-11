"use client";

import { useActionState, useState } from "react";
import { authorizeDepositRefund, cancelDepositRefund } from "./actions";
import controls from "../../../../rent/utilities/utilities.module.css";
import styles from "./refunds.module.css";

export function AuthorizationForm({
  statement,
  token,
  amount,
  isNewAttempt = false,
}: {
  statement: string;
  token: string;
  amount: string;
  isNewAttempt?: boolean;
}) {
  const [show, setShow] = useState(false);
  const [state, action, pending] = useActionState(
    authorizeDepositRefund.bind(null, statement),
    {},
  );
  if (state.message) return <p role="status">{state.message}</p>;
  if (!show)
    return (
      <button
        className={controls.primary}
        type="button"
        onClick={() => setShow(true)}
      >
        {isNewAttempt ? "Review another attempt" : "Review authorization"}
      </button>
    );
  return (
    <form action={action} className={styles.form}>
      <input type="hidden" name="authorizationToken" value={token} />
      <p>
        Authorize {amount} for the confirmed destination shown above. This saves
        your approval.
      </p>
      <div className={styles.actions}>
        <button className={controls.primary} disabled={pending} type="submit">
          {pending ? "Saving…" : "Save authorization"}
        </button>
        <button
          className={controls.link}
          disabled={pending}
          type="button"
          onClick={() => setShow(false)}
        >
          Back
        </button>
      </div>
      {state.error && (
        <p role="alert" className={controls.alert}>
          {state.error}
        </p>
      )}
    </form>
  );
}

export function CancelAuthorization({
  authorization,
}: {
  authorization: string;
}) {
  const [show, setShow] = useState(false);
  const [state, action, pending] = useActionState(
    cancelDepositRefund.bind(null, authorization),
    {},
  );
  if (state.message) return <p role="status">{state.message}</p>;
  if (!show)
    return (
      <button
        className={controls.link}
        type="button"
        onClick={() => setShow(true)}
      >
        Cancel authorization
      </button>
    );
  return (
    <form action={action} className={styles.form}>
      <p>
        The agreed refund will remain due. You can authorize it again after
        review.
      </p>
      <div className={styles.actions}>
        <button className={controls.primary} disabled={pending} type="submit">
          {pending ? "Cancelling…" : "Confirm cancellation"}
        </button>
        <button
          className={controls.link}
          disabled={pending}
          type="button"
          onClick={() => setShow(false)}
        >
          Back
        </button>
      </div>
      {state.error && (
        <p role="alert" className={controls.alert}>
          {state.error}
        </p>
      )}
    </form>
  );
}
