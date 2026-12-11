"use client";

import { useActionState } from "react";
import {
  releaseConfirmedRefundHold,
  requestRefundCaseRecheck,
} from "./case-actions";
import { refundCaseHref, type RefundCaseActionTarget } from "./case-view";
import styles from "../deposit-refund-sources/refund-sources.module.css";
import evidenceStyles from "./evidence.module.css";

export default function RefundCaseRecoveryForm({
  target,
  release,
}: {
  target: RefundCaseActionTarget;
  release: boolean;
}) {
  const submit = release
    ? releaseConfirmedRefundHold
    : requestRefundCaseRecheck;
  const [state, action, pending] = useActionState(
    submit.bind(null, target),
    {},
  );
  return (
    <form action={action} className={evidenceStyles.caseForm}>
      {!state.success && !state.refresh && (
        <button
          className={release ? styles.primary : styles.secondary}
          type="submit"
          disabled={pending}
        >
          {pending
            ? release
              ? "Closing request…"
              : "Queuing check…"
            : release
              ? "Close request and release payout hold"
              : "Check PalPluss again"}
        </button>
      )}
      {state.error && <p role="alert">{state.error}</p>}
      {state.success && <p role="status">{state.success}</p>}
      {state.refresh && (
        <a
          className={styles.link}
          href={refundCaseHref(target.authorizationId)}
        >
          Refresh payout status
        </a>
      )}
    </form>
  );
}
