import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowRight, ChevronDown, Search } from "lucide-react";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import { RefundSourceForm } from "./RefundSourceForm";
import {
  refundSourceId,
  refundSourceReport,
  refundSourcesHref,
  refundSourcesPage,
  refundSourcesPageSize,
  refundSourcesPath,
  type RefundSource,
} from "./source-view";
import styles from "./refund-sources.module.css";

export const metadata: Metadata = {
  title: "Deposit refund funding | MitaSafi Admin",
};
export const dynamic = "force-dynamic";

const localDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

async function readSources(landlord: string | undefined, page: number) {
  try {
    const { userId, error } = await requireAdmin();
    if (error || !userId) return null;
    const response = await createAdminClient()
      .rpc("get_lease_deposit_refund_sources", {
        p_actor_id: userId,
        p_offset: (page - 1) * refundSourcesPageSize,
        ...(landlord && { p_landlord_id: landlord }),
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const parsed = refundSourceReport.safeParse(response.data);
    if (response.error || !parsed.success) return null;
    if (
      landlord &&
      ((parsed.data.landlord && parsed.data.landlord.id !== landlord) ||
        parsed.data.rows.some((source) => source.landlord_id !== landlord))
    )
      return null;
    return parsed.data;
  } catch {
    return null;
  }
}

function SourceDetails({ source }: { source: RefundSource }) {
  return (
    <dl className={styles.sourceDetails}>
      <div>
        <dt>Palpluss merchant</dt>
        <dd>{source.merchant_id}</dd>
      </div>
      <div>
        <dt>Verification reference</dt>
        <dd>{source.verification_reference}</dd>
      </div>
      <div>
        <dt>Verified</dt>
        <dd>
          <time dateTime={source.verified_at}>
            {localDate.format(new Date(source.verified_at))}
          </time>
        </dd>
      </div>
      {source.suspended_at && (
        <div>
          <dt>Suspended</dt>
          <dd>
            <time dateTime={source.suspended_at}>
              {localDate.format(new Date(source.suspended_at))}
            </time>
          </dd>
        </div>
      )}
    </dl>
  );
}

function SourceStatus({ status }: { status: RefundSource["status"] }) {
  return (
    <span className={styles.status} data-status={status}>
      {status === "active" ? "Verified" : "Suspended"}
    </span>
  );
}

export default async function AdminDepositRefundSourcesPage({
  searchParams,
}: {
  searchParams: Promise<{
    landlord?: string | string[];
    page?: string | string[];
  }>;
}) {
  const params = await searchParams;
  const lookup = refundSourceId.safeParse(params.landlord);
  const landlordId = lookup.success ? lookup.data : undefined;
  const invalid =
    params.landlord !== undefined && params.landlord !== "" && !lookup.success;
  const page = refundSourcesPage(params.page);
  const report = invalid ? null : await readSources(landlordId, page);
  const pageCount = Math.max(
    1,
    Math.ceil((report?.count ?? 0) / refundSourcesPageSize),
  );
  const landlord = report?.landlord;
  const current = landlord && page === 1 ? report?.rows[0] : undefined;
  const history = report?.rows.slice(current ? 1 : 0) ?? [];

  return (
    <section
      className={styles.workspace}
      aria-labelledby="refund-funding-title"
    >
      <header className={styles.heading}>
        <Link href="/admin/payouts" className={styles.link}>
          <ArrowLeft size={17} aria-hidden="true" /> Payouts
        </Link>
        <h1 id="refund-funding-title">Deposit refund funding</h1>
        <p>
          Record Palpluss funding approval for landlord security deposit
          refunds.
        </p>
        <Link href="/admin/deposit-refund-evidence" className={styles.link}>Refund payment review</Link>
      </header>

      <form
        className={styles.search}
        role="search"
        method="get"
        action={refundSourcesPath}
      >
        <label htmlFor="refund-landlord">Find a landlord by account UUID</label>
        <div className={styles.searchControls}>
          <input
            key={landlordId}
            id="refund-landlord"
            name="landlord"
            type="search"
            defaultValue={landlordId}
            maxLength={36}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            required
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? "refund-landlord-error" : undefined}
          />
          <button type="submit" className={styles.secondary}>
            <Search size={16} aria-hidden="true" /> Find
          </button>
        </div>
        {invalid && (
          <p className={styles.error} role="alert" id="refund-landlord-error">
            Enter one complete landlord account UUID.
          </p>
        )}
        {(landlordId || invalid) && (
          <Link href={refundSourcesPath} className={styles.link}>
            All funding accounts
          </Link>
        )}
      </form>

      {!invalid && !report && (
        <section
          className={styles.section}
          aria-label="Funding account status"
          role="status"
        >
          <p>Couldn’t load funding accounts.</p>
          <a className={styles.link} href={refundSourcesHref(landlordId, page)}>
            Try again
          </a>
        </section>
      )}
      {report && page > pageCount && (
        <section className={styles.section} aria-label="Funding account page">
          <p>This page is no longer available.</p>
          <Link
            className={styles.link}
            href={refundSourcesHref(landlordId, pageCount)}
          >
            Go to the last page
          </Link>
        </section>
      )}
      {report && page <= pageCount && landlordId && !landlord && (
        <p className={styles.section}>
          No eligible landlord or funding record matches this UUID.
        </p>
      )}
      {current && landlord && (
        <section
          className={styles.section}
          aria-labelledby="current-refund-source"
        >
          <div className={styles.sectionHeader}>
            <h2 id="current-refund-source">{landlord.label}</h2>
            <SourceStatus status={current.status} />
          </div>
          <SourceDetails source={current} />
          {current.status === "active" && !landlord.eligible && (
            <p className={styles.muted}>This landlord account is inactive.</p>
          )}
          {current.status === "active" && (
            <details className={styles.suspend}>
              <summary>
                Suspend funding account{" "}
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <RefundSourceForm
                key={current.id}
                target={{
                  action: "suspend",
                  landlordId: landlord.id,
                  sourceId: current.id,
                  merchantId: current.merchant_id,
                }}
              />
            </details>
          )}
        </section>
      )}
      {landlord && page === 1 && current?.status !== "active" && (
        <section
          className={styles.section}
          aria-labelledby="verify-refund-source"
        >
          <h2 id="verify-refund-source">
            {current ? "Verify a funding account" : landlord.label}
          </h2>
          {landlord.eligible ? (
            <>
              <p className={styles.muted}>
                {current
                  ? "Save a new verification to restore or replace the suspended account."
                  : "This landlord has no verified refund funding account."}
              </p>
              <RefundSourceForm
                key={`verify-${landlord.id}-${current?.id ?? "first"}`}
                target={{
                  action: "verify",
                  landlordId: landlord.id,
                  sourceId: current?.id ?? null,
                }}
                previousMerchant={current?.merchant_id}
              />
            </>
          ) : (
            <p className={styles.muted}>
              This landlord account must be active before an account can be
              verified.
            </p>
          )}
        </section>
      )}
      {report && page <= pageCount && (!landlordId || history.length > 0) && (
        <section
          className={styles.section}
          aria-labelledby="refund-source-results"
        >
          <div className={styles.sectionHeader}>
            <h2 id="refund-source-results">
              {landlordId ? "Funding account history" : "Funding accounts"}
            </h2>
            {!landlordId && report.count > 0 && (
              <p className={styles.muted}>
                {report.count.toLocaleString("en-KE")} records
              </p>
            )}
          </div>
          {history.length > 0 ? (
            <ul className={styles.rows}>
              {history.map((source) => (
                <li key={source.id}>
                  {landlordId ? (
                    <div className={styles.historyEntry}>
                      <SourceStatus status={source.status} />
                      <SourceDetails source={source} />
                    </div>
                  ) : (
                    <Link
                      className={styles.row}
                      href={refundSourcesHref(source.landlord_id)}
                      prefetch={false}
                    >
                      <div>
                        <strong>{source.landlord_label}</strong>
                        <span className={styles.muted}>
                          {source.merchant_id}
                        </span>
                      </div>
                      <SourceStatus status={source.status} />
                      <ArrowRight size={17} aria-hidden="true" />
                    </Link>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className={styles.muted}>
              No funding accounts have been verified.
            </p>
          )}
        </section>
      )}
      {report && pageCount > 1 && page <= pageCount && (
        <nav className={styles.pagination} aria-label="Funding account pages">
          {page > 1 ? (
            <Link
              className={styles.link}
              href={refundSourcesHref(landlordId, page - 1)}
            >
              Previous
            </Link>
          ) : (
            <span />
          )}
          <span>
            Page {page} of {pageCount}
          </span>
          {page < pageCount ? (
            <Link
              className={styles.link}
              href={refundSourcesHref(landlordId, page + 1)}
            >
              Next
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </section>
  );
}
