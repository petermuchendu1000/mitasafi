"use client";

import { useActionState } from "react";
import Link from "next/link";
import type { ListingWaitlistAction } from "@/lib/listing-waitlist/action-links";
import { applyListingWaitlistLink } from "./actions";

const browseLink =
  "inline-flex min-h-11 items-center rounded text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export function UnavailableWaitlistLink() {
  return (
    <section className="space-y-3">
      <h1 className="text-2xl font-bold text-gray-950">
        Alert link unavailable
      </h1>
      <p className="text-sm leading-relaxed text-gray-600">
        You can request a fresh link from the rental listing.
      </p>
      <Link href="/properties" className={browseLink}>
        Browse rentals
      </Link>
    </section>
  );
}

export function WaitlistLinkForm({
  token,
  action,
}: {
  token: string;
  action: ListingWaitlistAction;
}) {
  const [state, submit, pending] = useActionState(
    applyListingWaitlistLink.bind(null, token),
    "idle",
  );
  if (state === "invalid") return <UnavailableWaitlistLink />;

  if (state === "confirmed" || state === "stopped") {
    return (
      <section className="space-y-3" role="status">
        <h1 className="text-2xl font-bold text-gray-950">
          {state === "confirmed"
            ? "Email confirmed"
            : "Availability alert stopped"}
        </h1>
        {state === "confirmed" && (
          <p className="text-sm leading-relaxed text-gray-600">
            We’ll email you when this rental is listed again.
          </p>
        )}
        <Link href="/properties" className={browseLink}>
          Browse rentals
        </Link>
      </section>
    );
  }

  const confirm = action === "confirm";
  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-bold text-gray-950">
        {confirm ? "Confirm your email" : "Stop this availability alert"}
      </h1>
      {confirm && (
        <p className="text-sm leading-relaxed text-gray-600">
          Confirm to get one email when this rental is listed again.
        </p>
      )}
      {state === "unavailable" && (
        <p className="text-sm text-red-700" role="alert">
          We couldn’t update the alert. Try again.
        </p>
      )}
      <form action={submit}>
        <button
          type="submit"
          className="action-primary inline-flex min-h-11 w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60 sm:w-fit"
          disabled={pending}
        >
          {pending ? "Updating…" : confirm ? "Confirm email" : "Stop alert"}
        </button>
      </form>
    </section>
  );
}
