"use client";

import { useState, useTransition, type FormEvent } from "react";
import type { ResidentContact } from "@/lib/tenant/resident-contact";
import { saveResidentContact } from "./actions";

const contactInputClass =
  "mt-1 min-h-11 w-full rounded-lg border border-gray-200 px-3 py-2.5 text-sm focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-500/20 aria-invalid:border-red-500";

export function ResidentContactForm({
  buildingId,
  initial,
}: {
  buildingId: string;
  initial: ResidentContact | null;
}) {
  const [name, setName] = useState(initial?.name ?? "");
  const [phone, setPhone] = useState(initial?.phone ?? "");
  const [published, setPublished] = useState(initial !== null);
  const [feedback, setFeedback] = useState<{
    ok: boolean;
    message: string;
    field?: keyof ResidentContact;
  } | null>(null);
  const [pending, startTransition] = useTransition();

  function update(values: ResidentContact | null) {
    setFeedback(null);
    startTransition(async () => {
      try {
        const result = await saveResidentContact(buildingId, values);
        if (!result.ok) {
          setFeedback(result);
          return;
        }
        setName(result.contact?.name ?? "");
        setPhone(result.contact?.phone ?? "");
        setPublished(result.contact !== null);
        setFeedback({
          ok: true,
          message: result.contact ? "Contact shared in My Home." : "Contact removed from My Home.",
        });
      } catch {
        setFeedback({ ok: false, message: "Could not update the resident contact. Try again." });
      }
    });
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    update({ name, phone });
  }

  return (
    <form
      onSubmit={onSubmit}
      aria-labelledby="resident-contact-title"
      className="mt-8 rounded-xl border border-gray-200 bg-white p-5"
    >
      <h2 id="resident-contact-title" className="font-semibold text-gray-900">Resident contact</h2>
      <p className="mt-1 text-sm text-gray-600">
        Share a contact for this building in My Home. Linked residents can see it while their lease is current.
      </p>
      <fieldset disabled={pending} className="mt-4">
        <legend className="sr-only">Contact to share</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className="text-sm font-medium text-gray-700">
            Contact name
            <input
              required
              maxLength={100}
              value={name}
              onChange={(event) => setName(event.target.value)}
              aria-invalid={feedback?.field === "name" || undefined}
              aria-describedby={feedback?.field === "name" ? "resident-contact-feedback" : undefined}
              className={contactInputClass}
            />
          </label>
          <label className="text-sm font-medium text-gray-700">
            Phone number
            <input
              required
              type="tel"
              maxLength={32}
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              aria-invalid={feedback?.field === "phone" || undefined}
              aria-describedby={feedback?.field === "phone" ? "resident-contact-feedback" : undefined}
              className={contactInputClass}
            />
          </label>
        </div>
        <div className="mt-4 flex flex-wrap gap-3">
          <button type="submit" className="action-primary min-h-11 rounded-xl px-4 py-2.5 text-sm font-medium disabled:opacity-60">
            {pending ? "Updating…" : published ? "Update shared contact" : "Share contact with residents"}
          </button>
          {published && (
            <button
              type="button"
              onClick={() => update(null)}
              className="min-h-11 rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-60"
            >
              Stop sharing
            </button>
          )}
        </div>
      </fieldset>
      {feedback && (
        <p
          id="resident-contact-feedback"
          role={feedback.ok ? "status" : "alert"}
          className={feedback.ok ? "mt-3 text-sm text-teal-800" : "mt-3 text-sm text-red-700"}
        >
          {feedback.message}
        </p>
      )}
    </form>
  );
}
