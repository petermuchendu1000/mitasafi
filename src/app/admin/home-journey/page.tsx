import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { listHomeJourneyLeads } from "./data";
import {
  formatHomeJourneyTime,
  homeJourneyLeadHref,
  homeJourneyLeadReference,
  homeJourneyPath,
  homeJourneyQueueHref,
  homeJourneyQueueStatus,
  homeJourneyStatusLabels,
} from "./home-journey-view";

export const metadata: Metadata = {
  title: "Find My Home leads | MitaSafi Admin",
};

type SearchParams = {
  status?: string | string[];
  after?: string | string[];
  reference?: string | string[];
};

const linkClass =
  "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold text-brand-700 underline underline-offset-4 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";
const requestLabels = {
  search: "Search request",
  property: "Property enquiry",
} as const;

export default async function HomeJourneyPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const query = await searchParams;
  const status =
    homeJourneyQueueStatus.safeParse(query.status).data ?? "new";
  const reference = homeJourneyLeadReference.safeParse(
    typeof query.reference === "string"
      ? query.reference.trim().toLowerCase()
      : null,
  );
  if (reference.success) redirect(homeJourneyLeadHref(reference.data));
  const result = await listHomeJourneyLeads(status, query.after);
  if (result.kind === "denied") redirect("/dashboard");

  return (
    <section
      className="mx-auto max-w-5xl space-y-6"
      aria-labelledby="home-journey-heading"
    >
      <header>
        <h1
          id="home-journey-heading"
          className="text-2xl font-bold text-gray-950"
        >
          Find My Home leads
        </h1>
        <p className="mt-1 text-sm text-gray-600">
          Review private rent, buy, and property requests routed to the team.
        </p>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-4">
        <nav
          aria-label="Home journey lead status"
          className="flex flex-wrap gap-1 rounded-lg border border-gray-200 bg-white p-1"
        >
          {homeJourneyQueueStatus.options.map((option) => (
            <Link
              key={option}
              href={homeJourneyQueueHref(option)}
              prefetch={false}
              aria-current={status === option ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-md px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 ${status === option ? "bg-brand-50 text-brand-800" : "text-gray-700 hover:bg-gray-100"}`}
            >
              {homeJourneyStatusLabels[option]}
            </Link>
          ))}
        </nav>

        <form
          action={homeJourneyPath}
          method="get"
          role="search"
          aria-label="Find home journey lead"
          className="w-full max-w-md space-y-1"
        >
          <input type="hidden" name="status" value={status} />
          <label
            htmlFor="home-journey-reference"
            className="block text-sm font-medium text-gray-800"
          >
            Lead reference
          </label>
          <div className="flex flex-wrap items-start gap-2">
            <input
              id="home-journey-reference"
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
                  ? "home-journey-reference-error"
                  : undefined
              }
            />
            <button
              type="submit"
              className="action-primary min-h-11 rounded-lg px-4 text-sm font-semibold"
            >
              Find lead
            </button>
          </div>
          {query.reference !== undefined && (
            <p
              id="home-journey-reference-error"
              className="text-sm text-red-700"
              role="alert"
            >
              Enter the full lead reference from the request receipt.
            </p>
          )}
        </form>
      </div>

      {result.kind === "unavailable" ? (
        <div
          role="alert"
          className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-800"
        >
          <p>We couldn’t load Find My Home leads.</p>
          <Link href={homeJourneyQueueHref(status)} className={linkClass}>
            Try again
          </Link>
        </div>
      ) : (
        <>
          {result.rows.length ? (
            <ul
              aria-label="Home journey leads"
              className="divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white"
            >
              {result.rows.map((lead) => (
                <li key={lead.id}>
                  <Link
                    href={homeJourneyLeadHref(lead.id)}
                    prefetch={false}
                    className="grid min-h-11 gap-3 rounded-lg p-4 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700 sm:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_auto] sm:items-center"
                  >
                    <span className="min-w-0">
                      <span className="block break-words font-semibold text-gray-950">
                        {lead.name}
                      </span>
                      <span className="mt-0.5 block font-mono text-xs text-brand-700 underline underline-offset-4 [overflow-wrap:anywhere]">
                        {lead.id}
                      </span>
                    </span>
                    <span className="text-sm text-gray-700">
                      {requestLabels[lead.lead_type]} · {lead.intent === "sale" ? "Sale" : "Rent"}
                      <time
                        dateTime={lead.created_at}
                        className="mt-0.5 block text-xs text-gray-600"
                      >
                        {formatHomeJourneyTime(lead.created_at)}
                      </time>
                    </span>
                    <span className="w-fit rounded-md border border-gray-200 px-2 py-1 text-xs font-semibold text-gray-800">
                      {homeJourneyStatusLabels[lead.status]}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl border border-gray-200 bg-white p-5 text-sm text-gray-700">
              {status === "all"
                ? "No Find My Home leads have been submitted."
                : `No ${homeJourneyStatusLabels[status].toLowerCase()} Find My Home leads.`}
            </p>
          )}
          {(result.paged || result.next) && (
            <nav
              aria-label="Home journey lead pages"
              className="flex flex-wrap justify-between gap-2"
            >
              {result.paged && (
                <Link href={homeJourneyQueueHref(status)} className={linkClass}>
                  First page
                </Link>
              )}
              {result.next && (
                <Link
                  href={homeJourneyQueueHref(status, result.next)}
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
