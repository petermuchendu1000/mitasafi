import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { contactTopicLabels } from "@/lib/contact/message";
import { listContactReviews } from "./data";
import {
  contactReference,
  contactReviewCaseHref,
  contactReviewLabels,
  contactReviewPath,
  contactReviewQueueHref,
  contactReviewState,
  formatContactReviewTime,
} from "./contact-review-view";

export const metadata: Metadata = { title: "Contact review | MitaSafi Admin" };

type SearchParams = {
  state?: string | string[];
  after?: string | string[];
  reference?: string | string[];
};

const linkClass =
  "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export default async function ContactReviewPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const query = await searchParams;
  const state =
    contactReviewState.safeParse(query.state).data ?? "needs_review";
  const reference = contactReference.safeParse(
    typeof query.reference === "string"
      ? query.reference.trim().toLowerCase()
      : null,
  );
  if (reference.success) redirect(contactReviewCaseHref(reference.data));
  const result = await listContactReviews(state, query.after);
  if (result.kind === "denied") redirect("/dashboard");

  return (
    <section
      className="mx-auto max-w-5xl space-y-6"
      aria-labelledby="contact-review-heading"
    >
      <header>
        <h1
          id="contact-review-heading"
          className="text-2xl font-bold text-gray-950"
        >
          Contact review
        </h1>
        <p className="mt-1 text-sm text-gray-600">
          Follow up on contact messages with an unconfirmed email handoff.
        </p>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <nav
          aria-label="Contact review status"
          className="flex flex-wrap gap-1 rounded-lg border border-gray-200 bg-white p-1"
        >
          {contactReviewState.options.map((option) => (
            <Link
              key={option}
              href={contactReviewQueueHref(option)}
              prefetch={false}
              aria-current={state === option ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 ${state === option ? "bg-brand-50 text-brand-800" : "text-gray-700 hover:bg-gray-100"}`}
            >
              {contactReviewLabels[option]}
            </Link>
          ))}
        </nav>

        <form
          action={contactReviewPath}
          method="get"
          role="search"
          aria-label="Find contact message"
          className="w-full max-w-md space-y-1"
        >
          <input type="hidden" name="state" value={state} />
          <label
            htmlFor="contact-reference"
            className="block text-sm font-medium text-gray-800"
          >
            Contact reference
          </label>
          <div className="flex flex-wrap items-start gap-2">
            <input
              id="contact-reference"
              name="reference"
              maxLength={36}
              required
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              className="min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700"
              aria-invalid={query.reference !== undefined || undefined}
              aria-describedby={
                query.reference !== undefined
                  ? "contact-reference-error"
                  : undefined
              }
            />
            <button
              type="submit"
              className="action-primary min-h-11 rounded-lg px-4 text-sm font-semibold"
            >
              Find case
            </button>
          </div>
          {query.reference !== undefined && (
            <p
              id="contact-reference-error"
              className="text-sm text-red-700"
              role="alert"
            >
              Enter the full contact reference from the message receipt.
            </p>
          )}
        </form>
      </div>

      {result.kind === "unavailable" ? (
        <div
          role="alert"
          className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-800"
        >
          <p>We couldn’t load contact reviews.</p>
          <Link href={contactReviewQueueHref(state)} className={linkClass}>
            Try again
          </Link>
        </div>
      ) : (
        <>
          {result.rows.length ? (
            <ul
              aria-label="Contact messages"
              className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white"
            >
              {result.rows.map((contact) => (
                <li key={contact.submission_id}>
                  <Link
                    href={contactReviewCaseHref(contact.submission_id)}
                    prefetch={false}
                    className="grid min-h-11 gap-3 rounded-lg p-4 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] sm:items-center"
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold text-gray-950">
                        {contactTopicLabels[contact.topic]}
                      </span>
                      <span className="mt-0.5 block font-mono text-xs text-brand-700 underline underline-offset-4 [overflow-wrap:anywhere]">
                        {contact.submission_id}
                      </span>
                    </span>
                    <span className="text-sm text-gray-700">
                      <time dateTime={contact.accepted_at}>
                        {formatContactReviewTime(contact.accepted_at)}
                      </time>
                      <span className="block text-xs text-gray-600">
                        {contact.attempt_count}{" "}
                        {contact.attempt_count === 1
                          ? "delivery attempt"
                          : "delivery attempts"}
                      </span>
                    </span>
                    <span className="w-fit rounded-md border border-gray-200 px-2 py-1 text-xs font-semibold text-gray-800">
                      {
                        contactReviewLabels[
                          contact.review_outcome ?? "needs_review"
                        ]
                      }
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-700">
              {state === "needs_review"
                ? "No contact messages need review."
                : state === "follow_up"
                  ? "No contact messages are waiting for follow-up."
                  : "No handled contact messages."}
            </p>
          )}
          {(result.paged || result.next) && (
            <nav
              aria-label="Contact review pages"
              className="flex flex-wrap justify-between gap-2"
            >
              {result.paged && (
                <Link
                  href={contactReviewQueueHref(state)}
                  className={linkClass}
                >
                  First page
                </Link>
              )}
              {result.next && (
                <Link
                  href={contactReviewQueueHref(state, result.next)}
                  className={`${linkClass} ml-auto`}
                >
                  Next page
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </section>
  );
}
