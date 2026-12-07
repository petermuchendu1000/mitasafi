"use client";

import { useActionState } from "react";
import { ChevronDown, LockKeyhole } from "lucide-react";
import { completePrivacyRequest } from "./actions";
import { privacyCaseHref } from "./privacy-view";
import styles from "./privacy.module.css";

export function ConfirmErasure({
  id,
  requestedAt,
}: {
  id: string;
  requestedAt: string;
}) {
  const [state, runAction, pending] = useActionState(
    completePrivacyRequest.bind(null, id, requestedAt),
    {},
  );

  return (
    <section className={styles.panel} aria-labelledby="complete-title">
      <header>
        <h2 id="complete-title">Complete request</h2>
        <p>
          Confirm this is the account holder’s request. Processing permanently
          removes sign-in access. Shared records listed above stay on file.
        </p>
      </header>
      <details className={styles.confirmation}>
        <summary>
          <LockKeyhole size={17} aria-hidden="true" /> Review confirmation{" "}
          <ChevronDown
            className={styles.summaryChevron}
            size={16}
            aria-hidden="true"
          />
        </summary>
        <form
          action={runAction}
          className={styles.confirmForm}
          aria-busy={pending}
        >
          <fieldset disabled={pending || state.reload}>
            <label htmlFor="confirm-privacy-erasure">
              Type <strong>ERASE</strong> to confirm
            </label>
            <input
              id="confirm-privacy-erasure"
              name="confirmation"
              required
              pattern="ERASE"
              maxLength={5}
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
            />
            <button type="submit" className={styles.danger}>
              {pending ? "Processing request…" : "Erase account data"}
            </button>
          </fieldset>
          {state.error && (
            <p className={styles.error} role="alert">
              {state.error}
            </p>
          )}
          {state.reload && (
            <a href={privacyCaseHref(id)} className={styles.link}>
              Reload request
            </a>
          )}
        </form>
      </details>
    </section>
  );
}
