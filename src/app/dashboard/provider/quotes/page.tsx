import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeft,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileText,
} from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import {
  getProviderQuoteCounts,
  getProviderQuotes,
  type ProviderQuoteFilter,
} from "@/lib/services/quotes";
import type { QuoteWithDetails } from "@/types/bookings";
import headerStyles from "../jobs/[id]/job-detail.module.css";
import listStyles from "../jobs/jobs.module.css";
import styles from "./provider-quotes.module.css";

const quotesPath = "/dashboard/provider/quotes";
const jobsPath = "/dashboard/provider/jobs";
const pageSize = 10;

const tabs: { key: ProviderQuoteFilter; label: string; empty: string }[] = [
  { key: "all", label: "All", empty: "No quotes yet" },
  { key: "pending", label: "Open", empty: "No open quotes" },
  { key: "accepted", label: "Accepted", empty: "No accepted quotes yet" },
  { key: "rejected", label: "Declined", empty: "No declined quotes" },
  { key: "expired", label: "Expired", empty: "No expired quotes" },
];

const money = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });
const dateFormat = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Nairobi",
});

function quoteHref(filter: ProviderQuoteFilter, page = 1) {
  const search = new URLSearchParams();
  if (filter !== "all") search.set("tab", filter);
  if (page > 1) search.set("page", String(page));
  return search.size ? `${quotesPath}?${search}` : quotesPath;
}

function quoteState(quote: QuoteWithDetails, asOf: Date) {
  const jobStatus = quote.booking?.status;
  if (quote.status === "accepted") {
    return jobStatus === "quote_accepted"
      ? { label: "Accepted", action: "Review and confirm booking", warm: true }
      : { label: "Accepted" };
  }
  if (quote.status === "rejected") {
    if (jobStatus === "quote_rejected" || jobStatus === "quote_pending") {
      return {
        label: "Declined",
        action: "Revise quote",
        compose: true,
        warm: true,
      };
    }
    return { label: "Declined" };
  }
  const open = quote.status === "sent" || quote.status === "viewed";
  const validUntil = quote.valid_until ? new Date(quote.valid_until) : null;
  if (quote.status === "expired" || (open && validUntil && validUntil < asOf)) {
    return { label: "Expired" };
  }
  if (open && jobStatus === "quote_pending") {
    return {
      label: "Ready to send",
      action: "Finish sending",
      compose: true,
      warm: true,
    };
  }
  if (quote.status === "viewed") return { label: "Seen by customer" };
  if (quote.status === "sent") return { label: "Awaiting reply" };
  if (quote.status === "superseded") return { label: "Replaced" };
  return { label: "Status unavailable" };
}

function QuoteRow({ quote, asOf }: { quote: QuoteWithDetails; asOf: Date }) {
  const { label, warm, action, compose } = quoteState(quote, asOf);
  const canOpenJob = quote.booking?.provider_id === quote.provider_id;
  const jobPath = `${jobsPath}/${quote.booking_id}`;
  const service = quote.booking?.service?.name || "Home service";
  const customer = quote.customer?.full_name;
  const titleId = `quote-${quote.id}-service`;
  const statusId = `quote-${quote.id}-status`;
  const factsId = `quote-${quote.id}-details`;
  const pending =
    (quote.status === "sent" || quote.status === "viewed") &&
    label !== "Expired";
  const end = quote.valid_until ? new Date(quote.valid_until) : null;
  const expiredAt = label === "Expired" && end && end < asOf;
  const showDeadline = pending && end && Number.isFinite(end.getTime());
  const responseDate =
    (quote.status === "accepted" || quote.status === "rejected") &&
    quote.responded_at;
  const dateLabel = expiredAt
    ? "Expired"
    : showDeadline
      ? "Valid until"
      : responseDate
        ? label
        : "Sent";
  const iso =
    expiredAt || showDeadline
      ? quote.valid_until
      : responseDate || quote.sent_at;
  const date = iso ? new Date(iso) : null;

  const content = (
    <div className={styles.body}>
      <p
        id={statusId}
        className={styles.status}
        data-attention={Boolean(warm && canOpenJob)}
      >
        {label}
      </p>
      <h2 id={titleId}>{service}</h2>
      <div id={factsId}>
        {customer && <p className={styles.customer}>{customer}</p>}
        <p className={styles.amount}>
          <span className="sr-only">Quote total </span>
          {quote.currency || "KES"} {money.format(quote.quoted_price)}
          {quote.revision_count > 0 && (
            <span className={styles.version}>
              {" "}
              · Version {quote.revision_count + 1}
            </span>
          )}
        </p>
        {date && Number.isFinite(date.getTime()) && (
          <p className={styles.date}>
            <CalendarDays size={15} strokeWidth={1.7} aria-hidden="true" />
            <span>
              {dateLabel}{" "}
              <time dateTime={iso || undefined}>{dateFormat.format(date)}</time>
            </span>
          </p>
        )}
        {canOpenJob && action && !compose && (
          <p className={styles.handoff}>{action}</p>
        )}
      </div>
    </div>
  );

  return (
    <li className={styles.quote}>
      {canOpenJob ? (
        <Link
          href={jobPath}
          prefetch={false}
          className={styles.row}
          aria-labelledby={`${titleId} ${statusId}`}
          aria-describedby={factsId}
        >
          {content}
          <ChevronRight
            size={19}
            strokeWidth={1.65}
            className={styles.chevron}
            aria-hidden="true"
          />
        </Link>
      ) : (
        <div className={styles.row}>{content}</div>
      )}
      {canOpenJob && compose && action && (
        <Link
          href={jobPath + "/quote"}
          className={listStyles.action}
          prefetch={false}
          aria-label={`${action} for ${service}`}
        >
          {action} <ChevronRight size={15} aria-hidden="true" />
        </Link>
      )}
    </li>
  );
}

export const metadata: Metadata = {
  title: "Quotes | Provider dashboard | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function ProviderQuotesPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string | string[]; page?: string | string[] }>;
}) {
  const query = await searchParams;
  const tab = tabs.find((item) => item.key === query.tab) ?? tabs[0];
  const parsed =
    typeof query.page === "string" && /^[1-9]\d*$/.test(query.page)
      ? Number(query.page)
      : 1;
  const page = Number.isSafeInteger(parsed * pageSize) ? parsed : 1;

  const { user, error: authError } = await getCachedUser();
  if (authError || !user)
    redirect(
      `/login?redirectTo=${encodeURIComponent(quoteHref(tab.key, page))}`,
    );
  const { providerId, error: providerError } = await getCachedProviderId();
  if (providerError || !providerId) redirect("/dashboard");

  const asOf = new Date();
  const [{ quotes, pagination, error, errorCode }, counts] = await Promise.all([
    getProviderQuotes({ providerId, filter: tab.key, asOf, page, pageSize }),
    getProviderQuoteCounts(providerId, asOf),
  ]);
  if (errorCode === "PGRST103" && page > 1) redirect(quoteHref(tab.key));
  const lastPage = Math.max(1, pagination.totalPages);
  if (!error && page > lastPage) redirect(quoteHref(tab.key, lastPage));

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${listStyles.page}`}
      aria-labelledby="provider-quotes"
    >
      <header className={headerStyles.heading}>
        <Link href={jobsPath} className={headerStyles.back}>
          <ArrowLeft size={17} aria-hidden="true" /> Jobs
        </Link>
        <h1 id="provider-quotes">Quotes</h1>
      </header>

      <nav className={listStyles.filters} aria-label="Quote status">
        {tabs.map(({ key, label }) => {
          const selected = key === tab.key;
          const count = selected && !error ? pagination.total : counts[key];
          return (
            <Link
              key={key}
              href={quoteHref(key)}
              aria-current={selected ? "page" : undefined}
            >
              <span>{label}</span>
              {Boolean(count) && (
                <span className={listStyles.count}>
                  {count?.toLocaleString("en-KE")}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      {error ? (
        <section className={listStyles.empty}>
          <h2>We couldn’t load your quotes</h2>
          <p>Try again to see the latest updates.</p>
          <a className={listStyles.action} href={quoteHref(tab.key, page)}>
            Reload quotes
          </a>
        </section>
      ) : quotes.length ? (
        <ul className={listStyles.list} aria-label="Quotes">
          {quotes.map((quote) => (
            <QuoteRow key={quote.id} quote={quote} asOf={asOf} />
          ))}
        </ul>
      ) : (
        <section className={listStyles.empty}>
          <FileText size={24} strokeWidth={1.65} aria-hidden="true" />
          <h2>{tab.empty}</h2>
          {(counts.all ?? 0) > 0 && tab.key !== "all" ? (
            <Link href={quotesPath} className={listStyles.action}>
              View all quotes
            </Link>
          ) : (
            tab.key === "all" && (
              <Link href={jobsPath} className={listStyles.action}>
                View job requests
              </Link>
            )
          )}
        </section>
      )}

      {!error && lastPage > 1 && (
        <nav aria-label="Quote pages" className={listStyles.pagination}>
          {page > 1 && (
            <Link
              href={quoteHref(tab.key, page - 1)}
              className={listStyles.previous}
              rel="prev"
            >
              <ChevronLeft size={16} aria-hidden="true" /> Previous
            </Link>
          )}
          <span>
            Page {page} of {lastPage}
          </span>
          {pagination.hasMore && (
            <Link
              href={quoteHref(tab.key, page + 1)}
              className={listStyles.next}
              rel="next"
            >
              Next <ChevronRight size={16} aria-hidden="true" />
            </Link>
          )}
        </nav>
      )}
    </article>
  );
}
