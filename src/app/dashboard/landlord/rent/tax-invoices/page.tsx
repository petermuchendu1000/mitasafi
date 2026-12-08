import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, Download } from "lucide-react";
import { redirect } from "next/navigation";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  landlordRentEtims,
  landlordRentEtimsPath,
  rentEtimsDocumentPath,
  rentEtimsStateLabel,
} from "@/lib/landlord/rent-etims";
import { landlordRentEtimsCreditNotesPath } from "@/lib/landlord/rent-etims-credit-notes";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../../../rent/rent-display";
import styles from "./tax-invoices.module.css";

export const metadata: Metadata = {
  title: "Rent tax invoices | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const pageSize = 25;
const maxPage = 40_001;
const count = new Intl.NumberFormat("en-KE");

function pageHref(page: number) {
  return page > 1
    ? `${landlordRentEtimsPath}?page=${page}`
    : landlordRentEtimsPath;
}

async function readInvoices(actor: string, page: number) {
  try {
    const { data, error } = await createAdminClient()
      .rpc("get_landlord_rent_etims", {
        p_actor_id: actor,
        p_limit: pageSize,
        p_offset: (page - 1) * pageSize,
      })
      .abortSignal(AbortSignal.timeout(10_000));
    const parsed = landlordRentEtims.safeParse(data);
    return error || !parsed.success ? null : parsed.data;
  } catch {
    return null;
  }
}

export default async function LandlordTaxInvoices({
  searchParams,
}: {
  searchParams?: Promise<{ page?: string | string[] }>;
} = {}) {
  const [{ user, error: authError }, { roles, error: roleError }, query] =
    await Promise.all([getCachedUser(), getCachedRoles(), searchParams]);
  if (authError || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(landlordRentEtimsPath)}`);
  if (roleError || !hasRole(roles, "landlord")) redirect("/dashboard");
  const requestedPage =
    typeof query?.page === "string" && /^[1-9]\d{0,4}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const page = requestedPage <= maxPage ? requestedPage : 1;
  const report = await readInvoices(user.id, page);
  const hasNext = Boolean(
    page < maxPage && report && report.count > page * pageSize,
  );

  return (
    <article className={`${homeFont.variable} ${styles.page}`}>
      <header>
        <Link className={styles.link} href="/dashboard/landlord/rent">
          <ArrowLeft size={16} aria-hidden="true" /> Rent overview
        </Link>
        <h1>Rent tax invoices</h1>
        <p className={styles.muted}>
          Track KRA eTIMS invoices for your rent bills.
        </p>
      </header>
      {!report ? (
        <section className={styles.panel} aria-labelledby="tax-unavailable">
          <h2 id="tax-unavailable">Couldn’t load tax invoices</h2>
          <a className={styles.link} href={pageHref(page)}>
            Try again
          </a>
        </section>
      ) : (
        <>
          <section className={styles.panel} aria-labelledby="tax-setup">
            <h2 id="tax-setup">Leases configured for eTIMS</h2>
            <p className={styles.figure}>
              {count.format(report.configured_leases)}
            </p>
            {report.configured_leases === 0 && (
              <p className={styles.muted}>
                No leases are set up for new eTIMS invoices.
              </p>
            )}
          </section>
          <section
            className={styles.panel}
            id="invoice-activity"
            aria-labelledby="tax-activity"
          >
            <h2 id="tax-activity">Invoice activity</h2>
            {report.rows.length > 0 ? (
              <ul className={styles.rows}>
                {report.rows.map((row) => (
                  <li key={row.id} className={styles.invoice}>
                    <div className={styles.identity}>
                      <h3>{formatRentMonth(row.month)} rent</h3>
                      {row.unit_label && (
                        <p className={styles.muted}>Unit {row.unit_label}</p>
                      )}
                    </div>
                    <div className={styles.invoiceStatus}>
                      <strong>
                        {formatRentAmount(row.amount, row.currency)}
                      </strong>
                      <p className={styles.state} data-state={row.state}>
                        {rentEtimsStateLabel[row.state]}
                      </p>
                    </div>
                    <dl className={styles.dates}>
                      <div>
                        <dt>Rent bill issued</dt>
                        <dd>
                          <time dateTime={row.bill_issued_on}>
                            {formatRentDate(row.bill_issued_on)}
                          </time>
                        </dd>
                      </div>
                      {row.state === "issued" && row.issued_on && (
                        <div>
                          <dt>Tax invoice issued</dt>
                          <dd>
                            <time dateTime={row.issued_on}>
                              {formatRentDate(row.issued_on)}
                            </time>
                          </dd>
                        </div>
                      )}
                      {row.state === "issued" && row.invoice_number && (
                        <div>
                          <dt>Invoice number</dt>
                          <dd className={styles.reference}>
                            {row.invoice_number}
                          </dd>
                        </div>
                      )}
                    </dl>
                    {row.state === "issued" && (
                      <div className={styles.invoiceActions}>
                        <a
                          className={styles.link}
                          href={rentEtimsDocumentPath(row.bill_id)}
                        >
                          <Download size={16} aria-hidden="true" />
                          Download tax invoice
                          <span className="sr-only">
                            {" "}
                            for {formatRentMonth(row.month)} rent
                            {row.unit_label ? `, unit ${row.unit_label}` : ""}
                          </span>
                        </a>
                        <Link
                          className={styles.link}
                          href={landlordRentEtimsCreditNotesPath(row.id)}
                        >
                          Credit notes
                          <span className="sr-only">
                            {" "}
                            for invoice {row.invoice_number}
                          </span>
                        </Link>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={styles.muted}>
                {report.count > 0
                  ? "No tax invoices on this page."
                  : "No tax invoice activity yet."}
              </p>
            )}
            {(page > 1 || hasNext) && (
              <nav className={styles.pages} aria-label="Invoice pages">
                {page > 1 && (
                  <Link
                    className={styles.link}
                    href={`${pageHref(page - 1)}#invoice-activity`}
                  >
                    Previous
                  </Link>
                )}
                <span className={styles.muted}>Page {count.format(page)}</span>
                {hasNext && (
                  <Link
                    className={styles.link}
                    href={`${pageHref(page + 1)}#invoice-activity`}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </section>
        </>
      )}
    </article>
  );
}
