"use client";

import { useActionState } from "react";
import { saveRentalReview, type RentalReviewAction } from "./review-action";
import styles from "./rental-income-review.module.css";

const initial: RentalReviewAction = {};

export function RentalIncomeReviewForm({
  month,
  property,
  revision,
}: {
  month: string;
  property: string;
  revision: string;
}) {
  const [result, submit, pending] = useActionState(
    saveRentalReview.bind(null, month, property, revision),
    initial,
  );

  return (
    <form className={styles.form} action={submit}>
      <button
        type="submit"
        className={styles.button}
        disabled={
          pending || result.outcome === "changed" || result.outcome === "saved"
        }
      >
        {pending ? "Saving…" : "Save reviewed version"}
      </button>
      {result.outcome === "saved" && (
        <p role="status">Reviewed version saved.</p>
      )}
      {result.outcome === "changed" && (
        <p role="alert">
          The recorded amounts changed. Reload to review the latest records.
        </p>
      )}
      {result.outcome === "error" && (
        <p role="alert">
          Couldn’t confirm the save. Try again or reload to check the saved
          versions.
        </p>
      )}
    </form>
  );
}
