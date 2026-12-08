"use client";

import { useActionState } from "react";
import { ShieldCheck } from "lucide-react";
import { reviewDepositRefundSource, type RefundSourceTarget } from "./actions";
import { refundSourcesHref } from "./source-view";
import styles from "./refund-sources.module.css";

export function RefundSourceForm({
  target,
  previousMerchant,
}: {
  target: RefundSourceTarget;
  previousMerchant?: string;
}) {
  const [state, submit, pending] = useActionState(
    reviewDepositRefundSource.bind(null, target),
    {},
  );
  const suspend = target.action === "suspend";

  return (
    <form className={styles.fields} action={submit} aria-busy={pending}>
      {state.success ? (
        <p className={styles.feedback} role="status">
          {state.success}{" "}
          <a href={refundSourcesHref(target.landlordId)}>Refresh status</a>
        </p>
      ) : (
        <>
          {!suspend && (
            <>
              <label className={styles.field}>
                Palpluss merchant UUID
                <input
                  name="merchant"
                  type="text"
                  defaultValue={previousMerchant}
                  maxLength={36}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </label>
              <label className={styles.field}>
                Provider verification reference
                <input
                  name="reference"
                  type="text"
                  maxLength={100}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </label>
            </>
          )}
          <label className={styles.check}>
            <input name="confirm" value="yes" type="checkbox" required />
            <span>
              {suspend
                ? "Suspend this account for future deposit refunds."
                : "I checked the provider’s confirmation of the landlord’s merchant account and authority to fund refunds."}
            </span>
          </label>
          {state.error && (
            <p className={styles.error} role="alert">
              {state.error}
            </p>
          )}
          <button
            className={suspend ? styles.secondary : styles.primary}
            type="submit"
            disabled={pending}
          >
            {!suspend && <ShieldCheck size={17} aria-hidden="true" />}
            {pending
              ? "Saving…"
              : suspend
                ? "Confirm suspension"
                : "Verify funding account"}
          </button>
        </>
      )}
    </form>
  );
}
