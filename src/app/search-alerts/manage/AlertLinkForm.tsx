"use client";

import { useActionState } from "react";
import Link from "next/link";
import { CheckCircle2 } from "lucide-react";
import { applySearchAlertLink } from "./actions";
import type { SearchAlertAction } from "@/lib/search-alerts/action-links";

const button =
  "action-primary inline-flex min-h-11 w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60 sm:w-fit";
const textLink =
  "inline-flex min-h-11 items-center rounded text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export function AlertLinkForm({
  token,
  action,
}: {
  token: string;
  action: SearchAlertAction;
}) {
  const [state, submit, pending] = useActionState(
    applySearchAlertLink.bind(null, token),
    "idle",
  );
  if (state === "confirmed" || state === "unsubscribed") {
    return (
      <section className="space-y-4" role="status">
        <CheckCircle2 className="text-brand-700" size={24} aria-hidden="true" />
        <h1 className="text-2xl font-bold text-gray-950">
          {state === "confirmed" ? "Email confirmed" : "You’re unsubscribed"}
        </h1>
        <p className="text-sm leading-6 text-gray-600">
          {state === "confirmed"
            ? "Your rental search can now send email alerts."
            : "Updates for this search have stopped on this channel."}
        </p>
        <Link href="/properties" className={textLink}>
          Browse rentals
        </Link>
      </section>
    );
  }
  if (state === "invalid") {
    return <InvalidAlertLink />;
  }

  const confirm = action === "confirm-email";
  const channel = action === "unsubscribe-sms" ? "SMS" : "email";
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold text-gray-950">
        {confirm ? "Confirm your rental alert" : `Stop ${channel} alerts`}
      </h1>
      <p className="text-sm leading-6 text-gray-600">
        {confirm
          ? "Confirm this email to get new listings that match your search."
          : "Turn off updates from this saved search on this channel."}
      </p>
      {state === "unavailable" && (
        <p role="alert" className="text-sm text-red-700">
          We couldn’t update the alert. Please try again.
        </p>
      )}
      <form action={submit}>
        <button type="submit" className={button} disabled={pending}>
          {pending ? "Updating…" : confirm ? "Confirm email" : "Unsubscribe"}
        </button>
      </form>
    </section>
  );
}

export function InvalidAlertLink() {
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold text-gray-950">
        Alert link unavailable
      </h1>
      <p className="text-sm leading-6 text-gray-600">
        The link may have expired. Sign in to manage a saved search or start a
        new one.
      </p>
      <div className="flex flex-wrap gap-x-4">
        <Link className={textLink} href="/dashboard/searches">
          Saved searches
        </Link>
        <Link className={textLink} href="/properties">
          Browse rentals
        </Link>
      </div>
    </section>
  );
}
