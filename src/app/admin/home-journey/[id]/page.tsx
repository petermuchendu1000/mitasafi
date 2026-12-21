import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getHomeJourneyLead } from "../data";
import {
  formatHomeJourneyTime,
  homeJourneyPath,
  homeJourneyStatusLabels,
} from "../home-journey-view";
import { HomeJourneyLeadForm } from "./HomeJourneyLeadForm";

export const metadata: Metadata = {
  title: "Find My Home lead | MitaSafi Admin",
};

const requestLabels = {
  search: "Search request",
  property: "Property enquiry",
} as const;
const backClass =
  "inline-flex min-h-11 items-center rounded-md text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

function Time({ at }: { at: string }) {
  return <time dateTime={at}>{formatHomeJourneyTime(at)}</time>;
}

export default async function HomeJourneyLeadPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const result = await getHomeJourneyLead(id.toLowerCase());
  if (result.kind === "denied") redirect("/dashboard");

  return (
    <section
      className="mx-auto max-w-3xl space-y-5"
      aria-labelledby="home-journey-lead-title"
    >
      <Link href={homeJourneyPath} prefetch={false} className={backClass}>
        Back to Find My Home leads
      </Link>
      {result.kind === "found" ? (
        <>
          <header>
            <h1
              id="home-journey-lead-title"
              className="break-words text-2xl font-bold text-gray-950"
            >
              {result.lead.name}
            </h1>
            <p className="mt-1 font-mono text-sm text-gray-600 [overflow-wrap:anywhere]">
              {result.lead.id}
            </p>
          </header>

          <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
            <dl className="grid gap-3 text-sm sm:grid-cols-2">
              <div>
                <dt className="font-semibold text-gray-800">Request type</dt>
                <dd className="mt-0.5 text-gray-700">
                  {requestLabels[result.lead.lead_type]}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-gray-800">Intent</dt>
                <dd className="mt-0.5 text-gray-700">
                  {result.lead.intent === "sale" ? "Buy" : "Rent"}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-gray-800">Status</dt>
                <dd className="mt-0.5 text-gray-700">
                  {homeJourneyStatusLabels[result.lead.status]}
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-gray-800">Submitted</dt>
                <dd className="mt-0.5 text-gray-700">
                  <Time at={result.lead.created_at} />
                </dd>
              </div>
              <div>
                <dt className="font-semibold text-gray-800">Last updated</dt>
                <dd className="mt-0.5 text-gray-700">
                  <Time at={result.lead.updated_at} />
                </dd>
              </div>
              {result.lead.listing_id && (
                <div className="sm:col-span-2">
                  <dt className="font-semibold text-gray-800">Listing reference</dt>
                  <dd className="mt-0.5 font-mono text-xs text-gray-700 [overflow-wrap:anywhere]">
                    {result.lead.listing_id}
                  </dd>
                </div>
              )}
            </dl>
          </div>

          <section
            aria-labelledby="home-journey-contact-title"
            className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
          >
            <h2
              id="home-journey-contact-title"
              className="font-semibold text-gray-900"
            >
              Private contact details
            </h2>
            <p className="text-sm text-gray-600">
              Use these details only to respond to this request.
            </p>
            <dl className="space-y-3 text-sm text-gray-800">
              <div>
                <dt className="font-semibold">Name</dt>
                <dd className="mt-0.5 break-words">{result.lead.name}</dd>
              </div>
              {result.lead.email && (
                <div>
                  <dt className="font-semibold">Email</dt>
                  <dd className="mt-0.5 break-words">{result.lead.email}</dd>
                </div>
              )}
              {result.lead.phone && (
                <div>
                  <dt className="font-semibold">Phone</dt>
                  <dd className="mt-0.5 break-words">{result.lead.phone}</dd>
                </div>
              )}
            </dl>
          </section>

          <section
            aria-labelledby="home-journey-criteria-title"
            className="space-y-3 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
          >
            <h2
              id="home-journey-criteria-title"
              className="font-semibold text-gray-900"
            >
              Request criteria
            </h2>
            <pre className="overflow-x-auto whitespace-pre-wrap break-words rounded-lg bg-gray-50 p-3 font-mono text-xs text-gray-800">
              {JSON.stringify(result.lead.criteria, null, 2)}
            </pre>
            {result.lead.message !== null && (
              <div className="text-sm text-gray-800">
                <h3 className="font-semibold">Message</h3>
                <p className="mt-1 whitespace-pre-wrap break-words">
                  {result.lead.message}
                </p>
              </div>
            )}
          </section>

          <section
            aria-labelledby="home-journey-review-title"
            className="space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
          >
            <div>
              <h2
                id="home-journey-review-title"
                className="font-semibold text-gray-900"
              >
                Team review
              </h2>
              <p className="mt-1 text-sm text-gray-600">
                Update the queue status or record private follow-up notes.
              </p>
            </div>
            <HomeJourneyLeadForm
              id={result.lead.id}
              expected={result.lead.status}
              notes={result.lead.admin_notes}
            />
          </section>
        </>
      ) : (
        <section
          className="rounded-xl border border-gray-200 bg-white p-5"
          role={result.kind === "unavailable" ? "alert" : undefined}
        >
          <h1
            id="home-journey-lead-title"
            className="text-lg font-semibold text-gray-950"
          >
            {result.kind === "unavailable"
              ? "We couldn’t load this Find My Home lead"
              : "Find My Home lead unavailable"}
          </h1>
        </section>
      )}
    </section>
  );
}
