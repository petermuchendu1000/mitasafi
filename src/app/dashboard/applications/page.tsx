import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import type { ApplicationStatus } from "@/lib/landlord/applications";
import { createClient } from "@/lib/supabase/server";
import {
  applicationDecisionHref,
  applicationHistoryHref,
  applicationHistoryPage,
  applicationId,
  applicationPageSize,
  applicationsPath,
} from "./history";
import { RefreshApplications, WithdrawalControl } from "./WithdrawalControl";

export const metadata: Metadata = {
  title: "Rental applications | MitaSafi",
  robots: { index: false },
};

const statusDetails: Record<
  ApplicationStatus,
  { label: string; next?: string }
> = {
  new: {
    label: "Sent",
    next: "Your application is ready for the landlord to review.",
  },
  reviewing: { label: "In review" },
  shortlisted: {
    label: "Shortlisted",
    next: "The landlord is considering your application.",
  },
  approved: {
    label: "Approved",
    next: "Speak with the landlord to agree on the lease and move-in details.",
  },
  rejected: { label: "Declined" },
  withdrawn: { label: "Withdrawn" },
};

const dateTime = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

const link =
  "inline-flex min-h-11 items-center gap-1 rounded-md text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

function ApplicationTime({ value }: { value: string }) {
  const time = new Date(value);
  return Number.isNaN(time.getTime()) ? (
    "Date unavailable"
  ) : (
    <time dateTime={value}>{dateTime.format(time)}</time>
  );
}

export default async function ApplicationsPage({
  searchParams,
}: {
  searchParams?: Promise<{ page?: string | string[]; application?: string | string[] }>;
}) {
  const params = await searchParams;
  const page = applicationHistoryPage(params?.page);
  const selection = applicationId.safeParse(params?.application);
  const focused = params?.application !== undefined;
  const pageHref = selection.success
    ? applicationDecisionHref(selection.data)
    : applicationHistoryHref(page);
  const first = (page - 1) * applicationPageSize;
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    redirect(`/login?redirectTo=${encodeURIComponent(pageHref)}`);
  }

  const ownedApplications = () => supabase
    .from("rental_applications")
    .select("id,listing_id,status,created_at,updated_at")
    .eq("applicant_id", user.id);
  const applicationRows = !focused
    ? ownedApplications()
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(first, first + applicationPageSize)
    : selection.success
      ? ownedApplications().eq("id", selection.data).limit(1)
      : { data: [], error: null };

  const [{ data: profile }, { count: unreadMessageCount }, history] =
    await Promise.all([
      supabase
        .from("profiles")
        .select("full_name,email,avatar_url")
        .eq("id", user.id)
        .maybeSingle(),
      supabase
        .from("booking_messages")
        .select("id,bookings!booking_id!inner(id)", {
          count: "exact",
          head: true,
        })
        .eq("bookings.customer_id", user.id)
        .eq("is_read", false)
        .neq("sender_id", user.id),
      applicationRows,
    ]);

  const applications = (history.data ?? []).slice(0, applicationPageSize);
  const hasNextPage = (history.data?.length ?? 0) > applicationPageSize;
  const listingIds = Array.from(
    new Set(applications.map(({ listing_id }) => listing_id)),
  );
  const listings = listingIds.length
    ? await supabase
        .from("listings_public")
        .select("id,title")
        .eq("status", "active")
        .in("id", listingIds)
    : { data: [], error: null };
  const listingTitles = new Map(
    (listings.data ?? []).map(({ id, title }) => [id, title]),
  );

  return (
    <CustomerDashboardShell
      profile={{
        userId: user.id,
        name: profile?.full_name || user.email?.split("@")[0] || "Account",
        email: profile?.email || user.email || "",
        avatarUrl: profile?.avatar_url ?? null,
        unreadMessageCount: unreadMessageCount ?? 0,
      }}
    >
      <div className="mx-auto max-w-3xl space-y-6">
        <header className="flex flex-wrap items-end justify-between gap-3 border-b border-gray-200 pb-5">
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-gray-950">
              Rental applications
            </h1>
            <p className="mt-2 leading-relaxed text-gray-600">
              Track applications you’ve sent to landlords.
            </p>
          </div>
          {focused ? (
            <Link href={applicationsPath} className={link}>
              <ChevronLeft size={16} aria-hidden="true" /> All applications
            </Link>
          ) : applications.length > 0 && (
            <Link href="/properties" className={link}>
              Browse homes
            </Link>
          )}
        </header>

        {history.error || !history.data ? (
          <section
            className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 sm:p-6"
            role="alert"
          >
            <h2 className="text-lg font-semibold text-gray-900">
              We couldn’t load your applications
            </h2>
            <RefreshApplications />
          </section>
        ) : applications.length === 0 && focused ? (
          <section className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
            <h2 className="text-lg font-semibold text-gray-900">This application is unavailable</h2>
          </section>
        ) : applications.length === 0 ? (
          <section className="space-y-3 rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
            <h2 className="text-lg font-semibold text-gray-900">
              {page === 1
                ? "No applications yet"
                : "No applications on this page"}
            </h2>
            {page === 1 ? (
              <>
                <p className="text-sm leading-relaxed text-gray-600">
                  When you apply for a home, you’ll find it here.
                </p>
                <Link href="/properties" className={link}>
                  Browse homes
                </Link>
              </>
            ) : (
              <Link href={applicationsPath} className={link}>
                Back to recent applications
              </Link>
            )}
          </section>
        ) : (
          <>
            {listings.error && (
              <div
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-gray-200 bg-white p-4"
                role="status"
              >
                <p className="text-sm text-gray-700">
                  We couldn’t load the listing names.
                </p>
                <RefreshApplications />
              </div>
            )}
            <ul className="space-y-4" aria-label="Application history">
              {applications.map((application) => {
                const title = listingTitles.get(application.listing_id);
                const details = Object.hasOwn(statusDetails, application.status)
                  ? statusDetails[application.status as ApplicationStatus]
                  : { label: "Status unavailable" };

                return (
                  <li
                    key={application.id}
                    id={`application-${application.id}`}
                    className="scroll-mt-4 space-y-4 rounded-xl border border-gray-200 bg-white p-5 target:border-brand-600 sm:p-6"
                    aria-labelledby={`title-${application.id}`}
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <h2
                        className="min-w-0 break-words text-lg font-semibold text-gray-950"
                        id={`title-${application.id}`}
                      >
                        {title ||
                          (listings.error
                            ? "Rental listing"
                            : "Listing unavailable")}
                      </h2>
                      <p
                        className="rounded-md border border-gray-200 px-2.5 py-1 text-sm font-semibold text-gray-900"
                        aria-live="polite"
                      >
                        {details.label}
                      </p>
                    </div>

                    <dl className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-gray-600">
                      <div className="flex flex-wrap gap-x-1.5">
                        <dt className="font-medium text-gray-800">Sent</dt>
                        <dd>
                          <ApplicationTime value={application.created_at} />
                        </dd>
                      </div>
                      {application.updated_at !== application.created_at && (
                        <div className="flex flex-wrap gap-x-1.5">
                          <dt className="font-medium text-gray-800">
                            Last updated
                          </dt>
                          <dd>
                            <ApplicationTime value={application.updated_at} />
                          </dd>
                        </div>
                      )}
                    </dl>

                    {details.next && (
                      <p className="text-sm leading-relaxed text-gray-700">
                        {details.next}
                      </p>
                    )}

                    <div className="flex flex-wrap items-start gap-x-4 gap-y-2 empty:hidden">
                      {title && (
                        <Link
                          href={`/listings/${application.listing_id}`}
                          className={link}
                        >
                          View listing
                        </Link>
                      )}
                      <WithdrawalControl
                        id={application.id}
                        status={application.status}
                      />
                    </div>
                  </li>
                );
              })}
            </ul>
            {!focused && (page > 1 || hasNextPage) && (
              <nav
                className="flex flex-wrap items-center justify-between gap-3"
                aria-label="Application history pages"
              >
                {page > 1 && (
                  <Link
                    href={applicationHistoryHref(page - 1)}
                    className={link}
                  >
                    <ChevronLeft size={16} aria-hidden="true" /> Newer
                    applications
                  </Link>
                )}
                {hasNextPage && (
                  <Link
                    href={applicationHistoryHref(page + 1)}
                    className={`${link} ml-auto`}
                  >
                    Older applications{" "}
                    <ChevronRight size={16} aria-hidden="true" />
                  </Link>
                )}
              </nav>
            )}
          </>
        )}
      </div>
    </CustomerDashboardShell>
  );
}
