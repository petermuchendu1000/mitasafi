"use client";

import { useActionState, useEffect, useRef } from "react";
import { saveHomeJourneyLead } from "../actions";
import {
  homeJourneyLeadStatus,
  homeJourneyStatusLabels,
  type HomeJourneyLeadStatus,
} from "../home-journey-view";

export function HomeJourneyLeadForm({
  id,
  expected,
  notes,
}: {
  id: string;
  expected: HomeJourneyLeadStatus;
  notes: string | null;
}) {
  const [result, submit, pending] = useActionState(
    saveHomeJourneyLead.bind(null, id, expected),
    {},
  );
  const feedback = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (result.message) feedback.current?.focus();
  }, [result]);

  return (
    <>
      <form action={submit} className="space-y-4">
        <fieldset disabled={pending} className="space-y-4">
          <legend className="sr-only">Update the team lead</legend>
          <div className="max-w-sm space-y-1">
            <label
              htmlFor="lead-status"
              className="block text-sm font-medium text-gray-800"
            >
              Lead status
            </label>
            <select
              id="lead-status"
              name="status"
              required
              defaultValue={expected}
              className="min-h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700"
            >
              {homeJourneyLeadStatus.options.map((status) => (
                <option key={status} value={status}>
                  {homeJourneyStatusLabels[status]}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <label
              htmlFor="lead-admin-notes"
              className="block text-sm font-medium text-gray-800"
            >
              Admin notes (optional)
            </label>
            <textarea
              id="lead-admin-notes"
              name="admin_notes"
              rows={5}
              maxLength={4000}
              defaultValue={notes ?? ""}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700"
            />
            <p className="text-xs text-gray-600">
              Notes are private to the admin team and changes are audited.
            </p>
          </div>
          <button
            type="submit"
            className="action-primary min-h-11 rounded-lg px-4 text-sm font-semibold disabled:opacity-50"
          >
            {pending ? "Saving…" : "Save lead"}
          </button>
        </fieldset>
      </form>
      {result.message && (
        <p
          ref={feedback}
          tabIndex={-1}
          role={result.result === "saved" ? "status" : "alert"}
          className={`text-sm outline-none ${result.result === "saved" ? "text-brand-800" : "text-red-700"}`}
        >
          {result.message}
        </p>
      )}
    </>
  );
}
