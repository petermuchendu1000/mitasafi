"use client";

import { useActionState, useEffect, useRef } from "react";
import { saveContactReview } from "../actions";
import type { ContactReviewState } from "../contact-review-view";

export function ContactReviewForm({
  id,
  expected,
}: {
  id: string;
  expected: ContactReviewState;
}) {
  const [result, submit, pending] = useActionState(
    saveContactReview.bind(null, id, expected),
    {},
  );
  const feedback = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (result.result === "saved") feedback.current?.focus();
  }, [result]);

  return (
    <>
      {expected !== "handled" && (
        <form action={submit} className="space-y-3">
          <fieldset disabled={pending} className="space-y-3">
            <legend className="sr-only">Record the review outcome</legend>
            {expected === "needs_review" ? (
              <div className="max-w-sm space-y-1">
                <label
                  htmlFor="review-outcome"
                  className="block text-sm font-medium text-gray-800"
                >
                  Review outcome
                </label>
                <select
                  id="review-outcome"
                  name="outcome"
                  required
                  defaultValue=""
                  className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700"
                >
                  <option value="">Choose an outcome</option>
                  <option value="follow_up">Needs follow-up</option>
                  <option value="handled">Handled</option>
                </select>
              </div>
            ) : (
              <input type="hidden" name="outcome" value="handled" />
            )}
            <button
              type="submit"
              className="action-primary min-h-11 rounded-lg px-4 text-sm font-semibold disabled:opacity-50"
            >
              {pending
                ? "Saving…"
                : expected === "follow_up"
                  ? "Mark handled"
                  : "Record review"}
            </button>
          </fieldset>
        </form>
      )}
      {result.message && (
        <p
          ref={feedback}
          tabIndex={result.result === "saved" ? -1 : undefined}
          role={result.result === "saved" ? "status" : "alert"}
          className={`text-sm ${result.result === "saved" ? "text-brand-800" : "text-red-700"}`}
        >
          {result.message}
        </p>
      )}
    </>
  );
}
