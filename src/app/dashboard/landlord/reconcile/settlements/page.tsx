import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  CircleAlert,
  Download,
  ReceiptText,
} from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  currentSettlementMonth,
  earliestSettlementMonth,
  maxSettlementPage,
  rentSettlementMonth,
  rentSettlementPath,
  settlementExceptionLabel,
  settlementPageSize,
  settlementReport,
  type SettlementReport,
} from "@/lib/landlord/rent-settlements";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../../../rent/rent-display";
import styles from "./settlements.module.css";

export const metadata: Metadata = {
  title: "Rent settlements | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const paymentsPath = "/dashboard/landlord/reconcile";
const amount = (value: number) => formatRentAmount(value);
const number = new Intl.NumberFormat("en-KE");

function reportHref(month: string, page = 1) {
  const query = new URLSearchParams({ month });
  if (page > 1) query.set("page", String(page));
  return `${rentSettlementPath}?${query}`;
}

async function loadSettlement(actor: string, month: string, page: number) {
  try {
    const { data, error } = await createAdminClient()
      .rpc("get_landlord_rent_settlements", {
        p_actor_id: actor,
        p_month: `${month}-01`,
        p_limit: settlementPageSize,
        p_offset: (page - 1) * settlementPageSize,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const parsed = settlementReport.safeParse(data);
    return !error && parsed.success && parsed.data.month === `${month}-01`
      ? parsed.data
      : null;
  } catch {
    return null;
  }
}

function day(date: string) {
  return <time dateTime={date}>{formatRentDate(date)}</time>;
}

function PostedAmount({
  label,
  sources,
  matched,
  value,
}: {
  label: string;
  sources: number;
  matched: number;
  value: number;
}) {
  return (
    <div>
      <dt>{label}</dt>
      {sources > 0 || matched > 0 ? (
        <>
          <dd className={styles.figure}>{amount(value)}</dd>
          <dd className={styles.muted}>
            {matched > 0
              ? `${number.format(matched)} matched ${matched === 1 ? "entry" : "entries"}`
              : "No matched entries"}
          </dd>
        </>
      ) : (
        <dd className={styles.unavailable}>Feed not connected</dd>
      )}
    </div>
  );
}

function MonthSnapshot({
  data,
  past,
}: {
  data: SettlementReport;
  past: boolean;
}) {
  if (!data.snapshot && !past) return null;
  const saved = data.snapshot;
  const cents = saved
    ? Math.round(data.totals.collected * 100) -
      Math.round(saved.collected * 100)
    : 0;
  const paymentCount = saved ? data.totals.payments - saved.payments : 0;
  return (
    <section aria-labelledby="snapshot" className={styles.panel}>
      <h2 id="snapshot">Month snapshot</h2>
      {saved ? (
        <>
          <p className={styles.muted}>Saved {day(saved.closed_at)}</p>
          <dl className={styles.snapshot}>
            <div>
              <dt>Verified rent when saved</dt>
              <dd>{amount(saved.collected)}</dd>
            </div>
            <div>
              <dt>Payments when saved</dt>
              <dd>{number.format(saved.payments)}</dd>
            </div>
          </dl>
          {(cents !== 0 || paymentCount !== 0) && (
            <p className={styles.snapshotDelta}>
              Changes since snapshot · {cents < 0 ? "−" : "+"}
              {amount(Math.abs(cents) / 100)} · {paymentCount < 0 ? "−" : "+"}
              {number.format(Math.abs(paymentCount))}{" "}
              {Math.abs(paymentCount) === 1 ? "payment" : "payments"}
            </p>
          )}
        </>
      ) : (
        <p className={styles.muted}>
          No snapshot has been saved for this month yet.
        </p>
      )}
    </section>
  );
}

function SettlementRows({ data }: { data: SettlementReport }) {
  return (
    <ul className={styles.records}>
      {data.rows.map((row) => (
        <li key={row.attempt_id} className={styles.payment}>
          <div>
            <h3>{amount(row.amount)}</h3>
            <p>
              Paid {day(row.paid_on)} · {formatRentMonth(row.period)} rent
            </p>
          </div>
          <div className={styles.posted} aria-label="Matched statement entries">
            {row.bank_posted_on && (
              <p>Bank · Posted {day(row.bank_posted_on)}</p>
            )}
            {row.paybill_posted_on && (
              <p>Paybill · Posted {day(row.paybill_posted_on)}</p>
            )}
            {!row.bank_posted_on && !row.paybill_posted_on && (
              <p>No statement match</p>
            )}
            {row.needs_attention && (
              <p className={styles.attention}>
                <CircleAlert size={15} aria-hidden="true" /> Needs attention
              </p>
            )}
          </div>
          <a
            className={styles.link}
            href={`/api/payments/rent/receipts/${row.attempt_id}`}
          >
            <ReceiptText size={16} aria-hidden="true" /> View receipt
            <span className={styles.receiptCode}> {row.receipt}</span>
          </a>
        </li>
      ))}
    </ul>
  );
}

function SettlementExceptions({ data }: { data: SettlementReport }) {
  const exceptionCount = data.feed.exceptions ?? data.feed.unmatched;
  if (exceptionCount === 0 && data.totals.needs_attention === 0) return null;
  return (
    <section className={styles.panel} aria-labelledby="settlement-review">
      <h2 id="settlement-review">Needs attention</h2>
      {data.totals.needs_attention > 0 && (
        <>
          <p className={styles.muted}>
            {number.format(data.totals.needs_attention)}{" "}
            {data.totals.needs_attention === 1
              ? "payment needs"
              : "payments need"}{" "}
            review.
          </p>
          <a className={styles.link} href="#settlement-payments">
            View verified payments <ArrowRight size={15} aria-hidden="true" />
          </a>
        </>
      )}
      {exceptionCount > 0 && (
        <p className={styles.muted}>
          {number.format(exceptionCount)}{" "}
          {exceptionCount === data.feed.unmatched ? (
            <>
              unmatched statement {exceptionCount === 1 ? "entry" : "entries"}{" "}
              posted this month.
            </>
          ) : (
            <>
              statement {exceptionCount === 1 ? "entry needs" : "entries need"}{" "}
              review, including {number.format(data.feed.unmatched)} unmatched.
            </>
          )}
          {data.exceptions.length < exceptionCount &&
            " Export CSV for the full list."}
        </p>
      )}
      {data.exceptions.length > 0 && (
        <ul className={styles.records}>
          {data.exceptions.map((row) => (
            <li key={row.entry_id} className={styles.exception}>
              <div>
                <h3>{settlementExceptionLabel(row.reason)}</h3>
                <p>
                  {row.source_kind === "bank" ? "Bank" : "Paybill"} · Posted{" "}
                  {day(row.posted_on)}
                </p>
              </div>
              <strong>{formatRentAmount(row.amount, row.currency)}</strong>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default async function LandlordRentSettlements({
  searchParams,
}: {
  searchParams?: Promise<{
    month?: string | string[];
    page?: string | string[];
  }>;
}) {
  const [{ user, error: authError }, { roles, error: roleError }, query] =
    await Promise.all([getCachedUser(), getCachedRoles(), searchParams]);
  if (authError || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(rentSettlementPath)}`);
  if (roleError || !hasRole(roles, "landlord")) redirect("/dashboard");

  const current = currentSettlementMonth();
  const month = rentSettlementMonth(query?.month, current) ?? current;
  const invalidMonth = query?.month !== undefined && month !== query.month;
  const selectedPage =
    typeof query?.page === "string" && /^[1-9]\d{0,4}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const page =
    !invalidMonth && selectedPage <= maxSettlementPage ? selectedPage : 1;
  const data = await loadSettlement(user.id, month, page);
  const hasNext = Boolean(
    page < maxSettlementPage && data && data.count > page * settlementPageSize,
  );

  return (
    <article className={`${homeFont.variable} ${styles.page}`}>
      <header className={styles.heading}>
        <Link className={styles.link} href={paymentsPath}>
          <ArrowLeft size={16} aria-hidden="true" /> Rent payments
        </Link>
        <h1>Rent settlements</h1>
      </header>
      <section className={styles.toolbar} aria-label="Reporting month">
        <form action={rentSettlementPath} className={styles.filters}>
          <label htmlFor="settlement-month">Month</label>
          <input
            type="month"
            id="settlement-month"
            name="month"
            defaultValue={month}
            min={earliestSettlementMonth}
            max={current}
            pattern="[0-9]{4}-(0[1-9]|1[0-2])"
            placeholder="YYYY-MM"
            required
          />
          <button className={styles.button} type="submit">
            Show month
          </button>
        </form>
        {data && (
          <a
            href={`${rentSettlementPath}/export?month=${month}`}
            className={styles.link}
          >
            <Download aria-hidden="true" size={16} /> Export CSV
          </a>
        )}
        {invalidMonth && (
          <p className={styles.muted} role="status">
            Choose a valid month up to {formatRentMonth(current)}. Showing the
            current month.
          </p>
        )}
      </section>
      {!data ? (
        <section
          className={styles.panel}
          aria-labelledby="settlement-unavailable"
        >
          <h2 id="settlement-unavailable">Couldn’t load rent settlements</h2>
          <a href={reportHref(month, page)} className={styles.link}>
            Try again
          </a>
        </section>
      ) : (
        <>
          <section
            className={styles.panel}
            aria-labelledby="settlement-summary"
          >
            <h2 id="settlement-summary">{formatRentMonth(month)}</h2>
            <div className={styles.summary}>
              <div className={styles.rentTotal}>
                <p className={styles.muted}>Verified rent</p>
                <p className={styles.figure}>{amount(data.totals.collected)}</p>
                <p className={styles.muted}>
                  {number.format(data.totals.payments)}{" "}
                  {data.totals.payments === 1 ? "payment" : "payments"} by
                  payment date
                </p>
              </div>
              <div className={styles.feedTotals}>
                <p className={styles.muted}>
                  Statement matches by posting date
                </p>
                <dl className={styles.statements}>
                  <PostedAmount
                    label="Bank deposits"
                    sources={data.sources.bank}
                    matched={data.feed.bank_matched}
                    value={data.feed.bank_matched_amount}
                  />
                  <PostedAmount
                    label="Paybill entries"
                    sources={data.sources.paybill}
                    matched={data.feed.paybill_matched}
                    value={data.feed.paybill_matched_amount}
                  />
                </dl>
              </div>
            </div>
          </section>
          <SettlementExceptions data={data} />
          <section
            className={styles.panel}
            id="settlement-payments"
            aria-labelledby="settlement-receipts"
          >
            <h2 id="settlement-receipts">Verified payments</h2>
            {data.rows.length > 0 ? (
              <SettlementRows data={data} />
            ) : (
              <p className={styles.muted}>
                {data.count
                  ? "No payments on this page."
                  : "No verified rent payments this month."}
              </p>
            )}
            {(page > 1 || hasNext) && (
              <nav aria-label="Settlement pages" className={styles.pagination}>
                {page > 1 && (
                  <Link
                    className={styles.link}
                    href={`${reportHref(month, page - 1)}#settlement-payments`}
                  >
                    Previous
                  </Link>
                )}
                <span className={styles.muted}>Page {number.format(page)}</span>
                {hasNext && (
                  <Link
                    className={styles.link}
                    href={`${reportHref(month, page + 1)}#settlement-payments`}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </section>
          <MonthSnapshot data={data} past={month < current} />
        </>
      )}
    </article>
  );
}
