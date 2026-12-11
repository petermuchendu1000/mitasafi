import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Wallet,
} from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getCachedUser, getCachedProviderId } from "@/lib/cache/queries";
import { minimumPayout } from "@/lib/payments/payout";
import { providerDispatchCopy } from "@/lib/payments/provider-payout-status";
import { formatVisitDateTime } from "@/lib/booking-time";
import {
  getProviderEarnings,
  getProviderTransactions,
} from "@/lib/services/payments";
import type { EarningsTransaction } from "@/types/payments";
import headerStyles from "../jobs/[id]/job-detail.module.css";
import styles from "./earnings.module.css";

export const metadata: Metadata = {
  title: "Earnings | MitaSafi Provider",
  robots: { index: false, follow: false },
};

const path = "/dashboard/provider/earnings";
const filters = [
  { value: "all", label: "All activity" },
  { value: "payment", label: "Payments" },
  { value: "payout", label: "Payouts" },
] as const;
type Filter = (typeof filters)[number]["value"];

const decimal = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const methods = {
  mpesa: "M-Pesa",
  card: "Card",
  cash: "Cash",
  bank_transfer: "Bank transfer",
};
const statuses = {
  completed: "Completed",
  pending: "Pending",
  processing: "Processing",
  failed: "Failed",
  cancelled: "Cancelled",
  refunded: "Refunded",
};
const payoutStatuses = {
  completed: "Completed",
  pending: "Requested",
  processing: "In progress",
  failed: "Unsuccessful",
  cancelled: "Closed",
  refunded: "Refunded",
};

function money(amount: number | null) {
  return amount == null
    ? "Unavailable"
    : `${amount < 0 ? "−" : ""}KES ${decimal.format(Math.abs(amount))}`;
}

function historyHref(type: Filter, cursor?: { date: string; id: string }) {
  const query = new URLSearchParams();
  if (type !== "all") query.set("type", type);
  if (cursor) {
    query.set("before", cursor.date);
    query.set("id", cursor.id);
  }
  return (query.size ? `${path}?${query}` : path) + "#activity";
}

function Transaction({ tx }: { tx: EarningsTransaction }) {
  const payment = tx.type === "payment";
  const Icon = payment ? ArrowDownLeft : ArrowUpRight;
  const date = formatVisitDateTime(tx.createdAt);
  const settled = tx.status === "completed" || tx.dispatchState === "paid";
  const open = tx.status === "pending" || tx.status === "processing";
  const dispatch = tx.dispatchState && (open || tx.dispatchState === "paid" || tx.dispatchState === "returned")
    ? providerDispatchCopy[tx.dispatchState]
    : null;
  const status = payment ? statuses[tx.status] : tx.walletReturned
    ? "Returned to wallet"
    : dispatch?.label ?? payoutStatuses[tx.status];
  const statusTone = tx.walletReturned || tx.dispatchState === "returned" ? "returned" : settled ? "completed" : tx.status;
  const amount = settled
    ? (payment && tx.amount > 0 ? "+" : "") + money(tx.amount)
    : money(Math.abs(tx.amount));
  return (
    <li className={styles.transaction}>
      <Icon size={19} className={styles.txIcon} aria-hidden="true" />
      <div className={styles.transactionBody}>
        <p className={styles.txLabel}>
          {payment ? "Payment received" : "Payout"}
        </p>
        <p className={styles.detail}>
          {methods[tx.method] ?? tx.method}
          {tx.destinationLastFour && ` ending in ${tx.destinationLastFour}`}
          {date && (
            <>
              {" "}
              · <time dateTime={tx.createdAt}>{date}</time>
            </>
          )}
        </p>
        {tx.reference && <p className={styles.detail}>{payment ? "Ref." : "Payout ref."} {tx.reference}</p>}
        {tx.receipt && <p className={styles.detail}>M-Pesa receipt {tx.receipt}</p>}
        {dispatch?.detail && !tx.walletReturned && <p className={styles.detail}>{dispatch.detail}</p>}
        {tx.platformFee != null && tx.platformFee > 0 && (
          <p className={styles.detail}>Fee deducted {money(tx.platformFee)}</p>
        )}
        {tx.bookingId && (
          <Link
            className={styles.link}
            href={`/dashboard/provider/jobs/${tx.bookingId}`}
            prefetch={false}
          >
            View job <ArrowUpRight size={14} aria-hidden="true" />
          </Link>
        )}
      </div>
      <div className={styles.transactionValue}>
        <p className={styles.amount} data-credit={payment && settled}>
          {amount}
        </p>
        <p className={styles.status} data-status={statusTone}>
          {status}
        </p>
      </div>
    </li>
  );
}

export default async function ProviderEarningsPage({
  searchParams,
}: {
  searchParams: Promise<{
    type?: string | string[];
    before?: string | string[];
    id?: string | string[];
  }>;
}) {
  const query = await searchParams;
  const type =
    filters.find((filter) => filter.value === query.type)?.value ?? "all";
  const cursor =
    typeof query.before === "string" && typeof query.id === "string"
      ? { date: query.before, id: query.id }
      : undefined;
  const { user } = await getCachedUser();
  if (!user) redirect("/login?redirectTo=%2Fdashboard%2Fprovider%2Fearnings");
  const { providerId } = await getCachedProviderId();
  if (!providerId) redirect("/dashboard");

  const [earnings, history] = await Promise.all([
    getProviderEarnings(),
    getProviderTransactions({ type, before: cursor }),
  ]);
  const { walletBalance, pendingPayouts, thisMonthEarnings, totalEarnings } =
    earnings.summary;
  const last = history.transactions.at(-1);
  const payoutReady =
    walletBalance != null &&
    walletBalance >= minimumPayout &&
    pendingPayouts === 0;

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      aria-labelledby="earnings-title"
    >
      <header className={headerStyles.heading}>
        <Link className={headerStyles.back} href="/dashboard/provider">
          <ArrowLeft size={17} aria-hidden="true" /> Dashboard
        </Link>
        <h1 id="earnings-title">Earnings</h1>
      </header>

      <section className={styles.wallet} aria-labelledby="available-title">
        <div className={styles.balance}>
          <h2 id="available-title">
            <Wallet size={19} aria-hidden="true" /> Available balance
          </h2>
          <p>{money(walletBalance)}</p>
        </div>
        <div className={styles.walletAction}>
          {payoutReady && (
            <Link
              className={`${styles.payout} action-primary`}
              href={`${path}/payout`}
            >
              Request payout <ArrowRight size={17} aria-hidden="true" />
            </Link>
          )}
          {pendingPayouts != null && pendingPayouts > 0 ? (
            <p>A payout is in progress.</p>
          ) : walletBalance != null && walletBalance < minimumPayout ? (
            <p>Minimum payout is KES {minimumPayout}.</p>
          ) : null}
        </div>
      </section>

      <dl className={styles.totals}>
        <div>
          <dt>Earned this month</dt>
          <dd>{money(thisMonthEarnings)}</dd>
        </div>
        <div>
          <dt>Lifetime earnings</dt>
          <dd>{money(totalEarnings)}</dd>
        </div>
        <div>
          <dt>Pending payouts</dt>
          <dd>{money(pendingPayouts)}</dd>
        </div>
      </dl>
      {earnings.error && (
        <p className={styles.note}>
          {earnings.error}{" "}
          <Link className={styles.link} href={path} prefetch={false}>
            Refresh earnings
          </Link>
        </p>
      )}

      <section
        className={styles.activity}
        id="activity"
        aria-labelledby="activity-title"
      >
        <h2 id="activity-title">Activity</h2>
        <nav className={styles.filters} aria-label="Filter by transaction type">
          {filters.map(({ value, label }) => (
            <Link
              key={value}
              href={historyHref(value)}
              aria-current={type === value ? "page" : undefined}
              prefetch={false}
            >
              {label}
            </Link>
          ))}
        </nav>
        {history.error ? (
          <p className={styles.empty}>
            Couldn’t load activity.{" "}
            <Link
              className={styles.link}
              href={historyHref(type, cursor)}
              prefetch={false}
            >
              Try again
            </Link>
          </p>
        ) : history.transactions.length ? (
          <ul className={styles.list}>
            {history.transactions.map((tx) => (
              <Transaction key={`${tx.type}-${tx.id}`} tx={tx} />
            ))}
          </ul>
        ) : (
          <p className={styles.empty}>
            {cursor
              ? "No older transactions."
              : type === "payment"
                ? "No payments received yet."
                : type === "payout"
                  ? "No payouts requested yet."
                  : "No activity yet. Payments and payouts will appear here."}
          </p>
        )}
        {(cursor || (history.hasMore && last)) && (
          <nav className={styles.pagination} aria-label="Activity pages">
            {cursor && (
              <Link
                className={styles.link}
                href={historyHref(type)}
                prefetch={false}
              >
                <ArrowLeft size={16} aria-hidden="true" /> Latest activity
              </Link>
            )}
            {history.hasMore && last && (
              <Link
                className={styles.link}
                href={historyHref(type, { date: last.createdAt, id: last.id })}
                prefetch={false}
              >
                Older activity <ArrowRight size={16} aria-hidden="true" />
              </Link>
            )}
          </nav>
        )}
      </section>
    </article>
  );
}
