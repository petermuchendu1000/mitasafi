import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, ReceiptText } from "lucide-react";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { homeFont } from "@/components/landing/home-font";
import {
  tenantUtilitiesPath,
  utilityCategoryLabel,
  utilityInvoiceList,
  utilityMeasureLabel,
  utilityPageSize,
  utilityReceiptPath,
  utilityStatusLabel,
  type UtilityInvoice,
} from "@/lib/landlord/utility-invoices";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../rent-display";
import { UtilityCheckout } from "./UtilityCheckout";
import styles from "./utilities.module.css";

export const metadata: Metadata = {
  title: "Utility bills | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const maxPage = Math.floor(1_000_000 / utilityPageSize) + 1;
const units = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 3 });
const href = (page: number) =>
  page > 1 ? `${tenantUtilitiesPath}?page=${page}` : tenantUtilitiesPath;

async function readUtilities(actor: string, page: number) {
  try {
    const response = await createAdminClient()
      .rpc("get_utility_invoices", {
        p_actor_id: actor,
        p_side: "tenant",
        p_limit: utilityPageSize,
        p_offset: (page - 1) * utilityPageSize,
      })
      .abortSignal(AbortSignal.timeout(8_000));
    const parsed = utilityInvoiceList.safeParse(response.data);
    return !response.error && parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

function MeteredCharge({ invoice }: { invoice: UtilityInvoice }) {
  if (
    invoice.previous === null ||
    invoice.current === null ||
    invoice.rate === null
  )
    return null;
  const suffix = utilityMeasureLabel[invoice.category];
  return (
    <details className={styles.meter}>
      <summary>Meter readings and rate</summary>
      <dl className={styles.details}>
        <div>
          <dt>Previous reading</dt>
          <dd>
            {units.format(invoice.previous)} {suffix}
          </dd>
        </div>
        <div>
          <dt>Current reading</dt>
          <dd>
            {units.format(invoice.current)} {suffix}
          </dd>
        </div>
        <div>
          <dt>Used</dt>
          <dd>
            {units.format(invoice.current - invoice.previous)} {suffix}
          </dd>
        </div>
        <div>
          <dt>Rate per {suffix}</dt>
          <dd>{formatRentAmount(invoice.rate)}</dd>
        </div>
      </dl>
    </details>
  );
}

function InvoiceCard({ invoice }: { invoice: UtilityInvoice }) {
  const title = utilityCategoryLabel[invoice.category];
  const month = formatRentMonth(invoice.period);
  return (
    <li className={styles.card}>
      <div className={styles.cardHeader}>
        <div>
          <h2>{title}</h2>
          <p className={styles.muted}>
            {month} · {invoice.unit_label}
          </p>
        </div>
        <div className={styles.figure}>
          <strong>{formatRentAmount(invoice.amount)}</strong>
          <p className={styles.status} data-paid={invoice.status === "paid"}>
            {utilityStatusLabel[invoice.status]}
          </p>
        </div>
      </div>
      <p className={styles.muted}>
        {invoice.paid_on ? "Paid" : "Due"}{" "}
        <time dateTime={invoice.paid_on ?? invoice.due_on}>
          {formatRentDate(invoice.paid_on ?? invoice.due_on)}
        </time>
      </p>
      {invoice.status === "paid" && invoice.needs_review && (
        <p className={styles.muted}>
          The payment provider sent an update that needs review.
        </p>
      )}
      <MeteredCharge invoice={invoice} />
      {invoice.status === "paid" && invoice.receipt && (
        <a className={styles.link} href={utilityReceiptPath(invoice.id)}>
          <ReceiptText size={16} aria-hidden="true" /> View utility receipt
          <span className="sr-only">
            {" "}
            for {title}, {month}
          </span>
        </a>
      )}
      {(invoice.status === "unpaid" ||
        invoice.status === "processing" ||
        invoice.status === "review") && (
        <UtilityCheckout
          invoiceId={invoice.id}
          invoiceAmount={invoice.amount}
          processing={invoice.status !== "unpaid"}
        />
      )}
    </li>
  );
}

export default async function TenantUtilities({
  searchParams,
}: { searchParams?: Promise<{ page?: string | string[] }> } = {}) {
  const query = (await searchParams)?.page;
  const requested =
    typeof query === "string" && /^[1-9]\d{0,4}$/.test(query)
      ? Number(query)
      : 1;
  const page = requested <= maxPage ? requested : 1;
  const client = await createClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(href(page))}`);

  const [{ data: profile }, unreadMessageCount, report] = await Promise.all([
    client
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
    readUtilities(user.id, page),
  ]);
  const shell = {
    userId: user.id,
    name: profile?.full_name || user.email?.split("@")[0] || "You",
    email: profile?.email || user.email || "",
    avatarUrl: profile?.avatar_url ?? null,
    unreadMessageCount,
  };
  const older = Boolean(
    report && page < maxPage && report.count > page * utilityPageSize,
  );

  return (
    <CustomerDashboardShell profile={shell}>
      <article className={`${homeFont.variable} ${styles.page}`}>
        <header className={styles.heading}>
          <Link href="/dashboard/rent" className={styles.link}>
            <ArrowLeft size={16} aria-hidden="true" /> My home
          </Link>
          <h1>Utility bills</h1>
          <p className={styles.muted}>
            View the charge and pay each bill by M-Pesa.
          </p>
        </header>
        {!report ? (
          <section
            className={styles.card}
            aria-label="Utility bills unavailable"
          >
            <p>Couldn’t load your utility bills.</p>
            <a className={styles.link} href={href(page)}>
              Try again
            </a>
          </section>
        ) : report.rows.length ? (
          <ul className={styles.list}>
            {report.rows.map((invoice) => (
              <InvoiceCard invoice={invoice} key={invoice.id} />
            ))}
          </ul>
        ) : (
          <p className={styles.card}>
            {page > 1
              ? "There are no utility bills on this page."
              : "No utility bills have been issued for your home yet."}
          </p>
        )}
        {report && (page > 1 || older) && (
          <nav className={styles.pagination} aria-label="Utility bill pages">
            {page > 1 && (
              <Link className={styles.link} href={href(page - 1)}>
                <ArrowLeft size={16} aria-hidden="true" /> Newer
              </Link>
            )}
            <span>Page {page}</span>
            {older && (
              <Link className={styles.link} href={href(page + 1)}>
                Older <ArrowRight size={16} aria-hidden="true" />
              </Link>
            )}
          </nav>
        )}
      </article>
    </CustomerDashboardShell>
  );
}
