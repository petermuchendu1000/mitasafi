import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { contactTopicLabels } from "@/lib/contact/message";
import { getContactReview } from "../data";
import {
  contactReviewLabels,
  contactReviewPath,
  formatContactReviewTime,
} from "../contact-review-view";
import { ContactReviewForm } from "./ContactReviewForm";

export const metadata: Metadata = { title: "Contact case | MitaSafi Admin" };

const deliveryLabels = {
  queued: "Email retry pending",
  sending: "Email attempt in progress",
  sent: "Accepted by the email service",
  failed: "Email handoff unconfirmed",
} as const;

function Time({ at }: { at: string }) {
  return <time dateTime={at}>{formatContactReviewTime(at)}</time>;
}

export default async function ContactReviewCasePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getContactReview(id.toLowerCase());
  if (result.kind === "denied") redirect("/dashboard");

  return (
    <section
      className="mx-auto max-w-3xl space-y-5"
      aria-labelledby="contact-case-title"
    >
      <Link
        href={contactReviewPath}
        prefetch={false}
        className="inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
      >
        Back to contact review
      </Link>
      {result.kind === "found" ? (
        <>
          <header>
            <h1
              id="contact-case-title"
              className="text-2xl font-bold text-gray-950"
            >
              {contactTopicLabels[result.contact.topic]}
            </h1>
            <p className="mt-1 font-mono text-sm text-gray-600 [overflow-wrap:anywhere]">
              {result.contact.submission_id}
            </p>
          </header>

          <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-semibold text-gray-800">Submitted</dt>
                <dd className="mt-0.5 text-gray-700">
                  <Time at={result.contact.accepted_at} />
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-gray-800">Delivery status</dt>
                <dd className="mt-0.5 text-gray-700">
                  {deliveryLabels[result.contact.status]}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-gray-800">
                  Delivery attempts
                </dt>
                <dd className="mt-0.5 text-gray-700">
                  {result.contact.attempt_count}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-gray-800">
                  Available for review until
                </dt>
                <dd className="mt-0.5 text-gray-700">
                  <Time
                    at={new Date(
                      Date.parse(result.contact.accepted_at) + 7 * 86_400_000,
                    ).toISOString()}
                  />
                </dd>
              </div>
              {result.contact.available_at && (
                <div>
                  <dt className="font-semibold text-gray-800">
                    {result.contact.status === "queued"
                      ? "Next attempt"
                      : "Attempt window ends"}
                  </dt>
                  <dd className="mt-0.5 text-gray-700">
                    <Time at={result.contact.available_at} />
                  </dd>
                </div>
              )}
              {result.contact.sent_at && (
                <div>
                  <dt className="font-semibold text-gray-800">
                    Accepted by the email service at
                  </dt>
                  <dd className="mt-0.5 text-gray-700">
                    <Time at={result.contact.sent_at} />
                  </dd>
                </div>
              )}
            </dl>
          </div>

          {result.contact.status === "failed" && (
            <>
              <section
                aria-labelledby="contact-source-title"
                className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
              >
                <h2
                  id="contact-source-title"
                  className="font-semibold text-gray-900"
                >
                  Submitted message
                </h2>
                <dl className="space-y-3 text-sm text-gray-800">
                  <div>
                    <dt className="font-semibold">Name supplied</dt>
                    <dd className="mt-0.5 [overflow-wrap:anywhere]">
                      {result.contact.name}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold">Reply email supplied</dt>
                    <dd className="mt-0.5 [overflow-wrap:anywhere]">
                      {result.contact.email}
                    </dd>
                  </div>
                  <div>
                    <dt className="font-semibold">Message</dt>
                    <dd className="mt-0.5 whitespace-pre-wrap [overflow-wrap:anywhere]">
                      {result.contact.message}
                    </dd>
                  </div>
                </dl>
              </section>
              <section
                aria-labelledby="contact-outcome-title"
                className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
              >
                <h2
                  id="contact-outcome-title"
                  className="font-semibold text-gray-900"
                >
                  Staff review
                </h2>
                <p className="text-sm text-gray-700">
                  Check the inbox for this reference. Use Follow-up to keep the
                  case visible until it has been handled.
                </p>
                <dl className="grid gap-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="font-semibold text-gray-800">
                      Current review
                    </dt>
                    <dd className="mt-0.5 text-gray-700">
                      {
                        contactReviewLabels[
                          result.contact.review_outcome ?? "needs_review"
                        ]
                      }
                    </dd>
                  </div>
                  {result.contact.reviewed_at && (
                    <div>
                      <dt className="font-semibold text-gray-800">
                        Last reviewed
                      </dt>
                      <dd className="mt-0.5 text-gray-700">
                        <Time at={result.contact.reviewed_at} />
                      </dd>
                    </div>
                  )}
                  {result.contact.reviewed_by && (
                    <div>
                      <dt className="font-semibold text-gray-800">
                        Reviewer account
                      </dt>
                      <dd className="mt-0.5 font-mono text-xs text-gray-700 [overflow-wrap:anywhere]">
                        {result.contact.reviewed_by}
                      </dd>
                    </div>
                  )}
                </dl>
                <ContactReviewForm
                  id={result.contact.submission_id}
                  expected={result.contact.review_outcome ?? "needs_review"}
                />
              </section>
            </>
          )}
        </>
      ) : (
        <section
          className="rounded-xl border border-gray-200 bg-white p-5"
          role={result.kind === "unavailable" ? "alert" : undefined}
        >
          <h1
            id="contact-case-title"
            className="text-lg font-semibold text-gray-950"
          >
            {result.kind === "unavailable"
              ? "We couldn’t load this contact case"
              : "Contact case unavailable"}
          </h1>
        </section>
      )}
    </section>
  );
}
