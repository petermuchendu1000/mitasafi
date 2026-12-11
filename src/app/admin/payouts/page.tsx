import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, ChevronRight, Search } from "lucide-react";
import { refundEvidencePath } from "../deposit-refund-evidence/case-view";
import { refundSourcesPath } from "../deposit-refund-sources/source-view";
import {
  listAdminPayouts,
  parseAdminPayoutPage,
  parseAdminPayoutReference,
  payoutReferenceLimit,
} from "@/lib/services/admin-payouts";
import {
  formatPayoutValue,
  payoutDate,
  payoutFilters,
  payoutHref,
  payoutMethodLabel,
  payoutPageSize,
  payoutPath,
  payoutStatus,
  payoutStatusLabel,
  type PayoutQueueParams,
} from "./payout-view";
import styles from "./payouts.module.css";

export const metadata: Metadata = { title: "Provider payouts | MitaSafi Admin" };

export default async function AdminPayoutsPage({ searchParams }: {
  searchParams: Promise<PayoutQueueParams>;
}) {
  const params = await searchParams;
  const { status, empty } = payoutStatus(params.status);
  const reference = parseAdminPayoutReference(params.reference) ?? "";
  const invalidReference = params.reference !== undefined &&
    params.reference !== "" && !reference &&
    (typeof params.reference !== "string" || !!params.reference.trim());
  const page = parseAdminPayoutPage(params.page);
  const results = invalidReference ? null : await listAdminPayouts({
    status, reference: reference || undefined, page, pageSize: payoutPageSize,
  });
  const pageCount = Math.max(1, Math.ceil((results?.total ?? 0) / payoutPageSize));
  const oldestFirst = status === "open" || status === "review";

  return (
    <section className={styles.workspace} aria-labelledby="payouts-title">
      <header className={styles.header}>
        <h1 id="payouts-title">Provider payouts</h1>
        <p>Track payout requests and record confirmed outcomes.</p>
        <nav aria-label="Refund operations" className="flex flex-wrap items-center gap-x-6">
          <Link className={styles.inlineLink} href={refundEvidencePath} prefetch={false}>
            Deposit refund review <ArrowRight size={16} aria-hidden="true" />
          </Link>
          <Link className={styles.inlineLink} href={refundSourcesPath} prefetch={false}>
            Deposit refund funding <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </nav>
      </header>

      <nav className={styles.filters} aria-label="Payout status">
        {payoutFilters.map((filter) => (
          <Link key={filter.status} href={payoutHref(filter.status, reference)}
            aria-current={status === filter.status ? "page" : undefined} prefetch={false}>
            {filter.label}
          </Link>
        ))}
      </nav>

      <form className={styles.search} method="get" action={payoutPath} role="search">
        <input type="hidden" name="status" value="all" />
        <label htmlFor="payout-reference">Find a payout</label>
        <div className={styles.searchControl}>
          <input key={reference} id="payout-reference" type="search" name="reference"
            defaultValue={reference} maxLength={payoutReferenceLimit}
            autoCapitalize="off" autoComplete="off" spellCheck={false}
            aria-invalid={invalidReference || undefined} aria-describedby="payout-search-hint" />
          <button type="submit" className={styles.button}>
            <Search size={16} aria-hidden="true" /> Search
          </button>
        </div>
        <p id="payout-search-hint" className={invalidReference ? styles.error : styles.hint}>
          {invalidReference
            ? "Enter one complete reference using letters, numbers, hyphens or underscores."
            : "Use a payout or PalPluss reference, M-Pesa receipt, payout ID or provider ID."}
        </p>
        {(reference || invalidReference) && (
          <Link className={styles.inlineLink} href={payoutHref(status)} prefetch={false}>Clear search</Link>
        )}
      </form>

      {results?.error ? (
        <div className={styles.empty} role="status">
          <p>Couldn’t load payouts.</p>
          <a className={styles.inlineLink} href={payoutHref(status, reference, page)}>Try again</a>
        </div>
      ) : results && (
        <section className={styles.results} aria-label="Payout results">
          <div className={styles.resultsHeader}>
            <p>{results.total.toLocaleString("en-KE")} {results.total === 1 ? "payout" : "payouts"}</p>
            {results.data.length > 0 && <p>{oldestFirst ? "Oldest first" : "Newest first"}</p>}
          </div>
          {page > pageCount ? (
            <div className={styles.empty}>
              <p>This page is no longer available.</p>
              <Link className={styles.inlineLink} href={payoutHref(status, reference, pageCount)}>Go to the last page</Link>
            </div>
          ) : results.data.length === 0 ? (
            <div className={styles.empty}>
              <p>{reference ? "No payouts match this search." : empty}</p>
              {status !== "all" && (
                <Link className={styles.inlineLink} href={payoutHref("all", reference)} prefetch={false}>View all payouts</Link>
              )}
            </div>
          ) : (
            <ul className={styles.rows} role="list">
              {results.data.map((payout) => (
                <li key={payout.id}>
                  <Link className={styles.row} href={payoutHref(status, reference, page, payout.id)} prefetch={false}>
                    <div className={styles.rowOwner}>
                      <strong>{payout.providerName ?? "Provider record unavailable"}</strong>
                      <span>{payout.reference ?? payout.id}</span>
                    </div>
                    <div className={styles.rowAmount}>
                      <strong>{formatPayoutValue(payout.amount, payout.currency)}</strong>
                      <span>{payoutMethodLabel(payout.method)}</span>
                    </div>
                    <div className={styles.rowStatus}>
                      <span className={styles.status} data-status={payout.status}>{payoutStatusLabel(payout.status)}</span>
                      {payout.reviewRequired && <span className={styles.flag}>Flagged</span>}
                    </div>
                    <time className={styles.rowDate} dateTime={payout.requestedAt}>{payoutDate(payout.requestedAt)}</time>
                    <ChevronRight size={18} className={styles.chevron} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {pageCount > 1 && page <= pageCount && (
            <nav className={styles.pagination} aria-label="Payout pages">
              {page > 1 ? <Link href={payoutHref(status, reference, page - 1)} prefetch={false}>Previous</Link> : <span />}
              <span>Page {page} of {pageCount}</span>
              {page < pageCount ? <Link href={payoutHref(status, reference, page + 1)} prefetch={false}>Next</Link> : <span />}
            </nav>
          )}
        </section>
      )}
    </section>
  );
}
