import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, ArrowRight, Download } from "lucide-react";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { homeFont } from "@/components/landing/home-font";
import {
  rentEtimsDocumentPath,
  rentEtimsStateLabel,
  tenantRentEtimsPath,
  type RentEtimsInvoice,
} from "@/lib/landlord/rent-etims";
import { tenantRentEtimsCreditNotesPath } from "@/lib/landlord/rent-etims-credit-notes";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createClient } from "@/lib/supabase/server";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../rent-display";
import { readTenantTaxInvoices } from "./read";
import styles from "./tax-invoices.module.css";

export const metadata: Metadata = {
  title: "Rent tax invoices | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const pageSize = 25;
const maxPage = 40_001;
const pageLink = (page: number) =>
  page > 1 ? `${tenantRentEtimsPath}?page=${page}` : tenantRentEtimsPath;

function InvoiceRow({ invoice }: { invoice: RentEtimsInvoice }) {
  const month = formatRentMonth(invoice.month);
  return (
    <li className={styles.row}>
      <div className={styles.rowHeader}>
        <div>
          <h2>{month} rent</h2>
          {invoice.unit_label && (
            <p className={styles.detail}>Unit {invoice.unit_label}</p>
          )}
        </div>
        <span className={styles.status} data-state={invoice.state}>
          {rentEtimsStateLabel[invoice.state]}
        </span>
      </div>
      <p className={styles.amount}>
        {formatRentAmount(invoice.amount, invoice.currency)}
      </p>
      {invoice.issued_on ? (
        <>
          <p className={styles.detail}>
            Invoice issued{" "}
            <time dateTime={invoice.issued_on}>
              {formatRentDate(invoice.issued_on)}
            </time>
          </p>
          <p className={styles.reference}>{invoice.invoice_number}</p>
          <a
            href={rentEtimsDocumentPath(invoice.bill_id)}
            className={styles.link}
          >
            <Download size={16} aria-hidden="true" /> Download tax invoice
            <span className="sr-only">
              {` for ${month}${invoice.unit_label ? `, unit ${invoice.unit_label}` : ""}`}
            </span>
          </a>
          <div>
            <Link
              className={styles.link}
              href={tenantRentEtimsCreditNotesPath(invoice.bill_id)}
            >
              View credit notes
              <ArrowRight size={15} aria-hidden="true" />
              <span className="sr-only"> for {month} rent</span>
            </Link>
          </div>
        </>
      ) : (
        <p className={styles.detail}>
          Bill issued{" "}
          <time dateTime={invoice.bill_issued_on}>
            {formatRentDate(invoice.bill_issued_on)}
          </time>
        </p>
      )}
    </li>
  );
}

export default async function TenantTaxInvoicesPage({
  searchParams,
}: {
  searchParams?: Promise<{ page?: string | string[] }>;
}) {
  const param = (await searchParams)?.page;
  const requested =
    typeof param === "string" && /^[1-9]\d{0,4}$/.test(param)
      ? Number(param)
      : 1;
  const page = requested <= maxPage ? requested : 1;
  const client = await createClient();
  const {
    data: { user },
    error,
  } = await client.auth.getUser();
  if (error || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(pageLink(page))}`);

  const [{ data: profile }, unreadMessageCount, invoices] = await Promise.all([
    client
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
    readTenantTaxInvoices(user.id, pageSize, (page - 1) * pageSize),
  ]);

  const shell = {
    userId: user.id,
    name: profile?.full_name || user.email?.split("@")[0] || "You",
    email: profile?.email || user.email || "",
    avatarUrl: profile?.avatar_url ?? null,
    unreadMessageCount,
  };

  return (
    <CustomerDashboardShell profile={shell}>
      <article className={`${homeFont.variable} ${styles.page}`}>
        <header className={styles.heading}>
          <Link href="/dashboard/rent" className={styles.link}>
            <ArrowLeft size={16} aria-hidden="true" /> My home
          </Link>
          <h1>Rent tax invoices</h1>
        </header>
        {!invoices ? (
          <div className={styles.empty}>
            <p>Couldn’t load your tax invoices.</p>
            <a href={pageLink(page)} className={styles.link}>
              Try again
            </a>
          </div>
        ) : (
          <>
            {invoices.rows.length ? (
              <ul className={styles.list}>
                {invoices.rows.map((invoice) => (
                  <InvoiceRow key={invoice.id} invoice={invoice} />
                ))}
              </ul>
            ) : (
              <p className={styles.empty}>
                {page === 1
                  ? "No tax invoices are available yet."
                  : "There are no invoices on this page."}
              </p>
            )}
            {(page > 1 || invoices.count > page * pageSize) && (
              <nav className={styles.pagination} aria-label="Tax invoice pages">
                {page > 1 && (
                  <Link href={pageLink(page - 1)} className={styles.link}>
                    <ArrowLeft size={16} aria-hidden="true" /> Newer
                  </Link>
                )}
                <span>Page {page}</span>
                {page < maxPage && invoices.count > page * pageSize && (
                  <Link href={pageLink(page + 1)} className={styles.link}>
                    Older <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                )}
              </nav>
            )}
          </>
        )}
      </article>
    </CustomerDashboardShell>
  );
}
