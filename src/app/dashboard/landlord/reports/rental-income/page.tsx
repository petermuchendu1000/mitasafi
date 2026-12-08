import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Download } from "lucide-react";
import { redirect } from "next/navigation";
import { homeFont } from "@/components/landing/home-font";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  currentRentalIncomeMonth,
  earliestRentalIncomeMonth,
  rentalIncomeExportPath,
  rentalIncomeMonth,
  rentalIncomePageSize,
  rentalIncomePath,
  rentalIncomePropertyKey,
  rentalIncomeReport,
  type RentalIncomeReport,
} from "@/lib/landlord/rental-income";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../../../rent/rent-display";
import { RentalIncomeReview } from "./RentalIncomeReview";
import styles from "./rental-income.module.css";

export const metadata: Metadata = {
  title: "Rental income worksheet | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const maxPage = 40_001;
const officialPortal = "https://erits.kra.go.ke";
const number = new Intl.NumberFormat("en-KE");

function reportQuery(month: string, property: string | null) {
  const query = new URLSearchParams({ month });
  if (property) query.set("property", property);
  return query;
}

function pageHref(month: string, property: string | null, page = 1) {
  const query = reportQuery(month, property);
  if (page > 1) query.set("page", String(page));
  return `${rentalIncomePath}?${query}`;
}

async function readReport(
  actor: string,
  month: string,
  property: string | null,
  page: number,
) {
  try {
    const { data, error } = await createAdminClient()
      .rpc("get_landlord_erits_collections", {
        p_actor_id: actor,
        p_month: `${month}-01`,
        p_limit: rentalIncomePageSize,
        p_offset: (page - 1) * rentalIncomePageSize,
        ...(property ? { p_scope: property } : {}),
      })
      .abortSignal(AbortSignal.timeout(10_000));
    if (error?.code === "42501" || (!error && data === null))
      return { status: "scope" as const };
    const parsed = rentalIncomeReport.safeParse(data);
    if (
      error ||
      !parsed.success ||
      parsed.data.month !== `${month}-01` ||
      parsed.data.scope !== property ||
      parsed.data.rows.length > rentalIncomePageSize ||
      parsed.data.rows.some((row) => !row.received_on.startsWith(`${month}-`))
    ) {
      return { status: "error" as const };
    }
    return { status: "ready" as const, report: parsed.data };
  } catch {
    return { status: "error" as const };
  }
}

function ReceiptRows({ rows }: { rows: RentalIncomeReport["rows"] }) {
  return (
    <ul className={styles.receipts}>
      {rows.map((row) => (
        <li className={styles.receipt} key={row.id}>
          <div>
            <h3>{row.property_label || "Property not recorded"}</h3>
            <p className={styles.muted}>
              {row.unit_label && row.unit_label !== row.property_label
                ? `Unit ${row.unit_label} · `
                : ""}
              {row.source === "palpluss" ? "Palpluss" : "Rent ledger"}
            </p>
          </div>
          <div className={styles.entryAmount}>
            <strong>{formatRentAmount(row.amount)}</strong>
            {row.needs_review && (
              <p className={styles.attention}>Needs review</p>
            )}
          </div>
          <dl className={styles.dates}>
            <div>
              <dt>Received</dt>
              <dd>
                <time dateTime={row.received_on}>
                  {formatRentDate(row.received_on)}
                </time>
              </dd>
            </div>
            <div>
              <dt>Rent month</dt>
              <dd>
                {row.period ? formatRentMonth(row.period) : "Not recorded"}
              </dd>
            </div>
          </dl>
        </li>
      ))}
    </ul>
  );
}

export default async function RentalIncomePage({
  searchParams,
}: {
  searchParams?: Promise<{
    month?: string | string[];
    property?: string | string[];
    page?: string | string[];
  }>;
} = {}) {
  const [session, roles, query] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
    searchParams,
  ]);
  if (session.error || !session.user)
    redirect(`/login?redirectTo=${encodeURIComponent(rentalIncomePath)}`);
  if (roles.error || !hasRole(roles.roles, "landlord")) redirect("/dashboard");

  const currentMonth = currentRentalIncomeMonth();
  const selectedMonth =
    query?.month === undefined
      ? currentMonth
      : rentalIncomeMonth(query.month, currentMonth);
  const rawProperty = query?.property;
  const parsedProperty = rentalIncomePropertyKey.safeParse(rawProperty);
  const property = parsedProperty.success ? parsedProperty.data : null;
  const invalid =
    !selectedMonth ||
    (rawProperty !== undefined && rawProperty !== "" && !property);
  const month = selectedMonth ?? currentMonth;
  const requestedPage =
    typeof query?.page === "string" && /^[1-9]\d{0,4}$/.test(query.page)
      ? Number(query.page)
      : 1;
  const page = requestedPage <= maxPage ? requestedPage : 1;
  const result = invalid
    ? { status: "invalid" as const }
    : await readReport(session.user.id, month, property, page);
  const report = result.status === "ready" ? result.report : null;
  const hasNext = Boolean(
    page < maxPage && report && report.count > page * rentalIncomePageSize,
  );
  const selectedProperty = report?.properties.find(
    (option) => option.key === property,
  );
  const activeProperties =
    report?.properties.filter((entry) => entry.count > 0) ?? [];

  return (
    <article className={`${homeFont.variable} ${styles.page}`}>
      <header className={styles.header}>
        <Link className={styles.link} href="/dashboard/landlord/reports">
          <ArrowLeft size={16} aria-hidden="true" /> Reports
        </Link>
        <h1>Rental income worksheet</h1>
        <p className={styles.muted}>
          Review recorded rent by the date you received it.
        </p>
      </header>

      <form className={styles.filters} action={rentalIncomePath}>
        <div className={styles.filterField}>
          <label htmlFor="worksheet-month-filter">Month received</label>
          <input
            id="worksheet-month-filter"
            type="month"
            name="month"
            defaultValue={month}
            min={earliestRentalIncomeMonth}
            max={currentMonth}
            required
          />
        </div>
        <div className={styles.filterField}>
          <label htmlFor="worksheet-property-filter">Property</label>
          <select
            id="worksheet-property-filter"
            name="property"
            defaultValue={selectedProperty?.key ?? ""}
          >
            <option value="">All properties</option>
            {report?.properties.map((option) => (
              <option key={option.key} value={option.key}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className={styles.button}>
          Update worksheet
        </button>
      </form>

      {!report ? (
        <section className={styles.panel} aria-labelledby="rental-income-error">
          <h2 id="rental-income-error">
            {result.status === "invalid"
              ? "Choose a valid month and property"
              : result.status === "scope"
                ? "Property unavailable"
                : "Couldn’t load the worksheet"}
          </h2>
          {result.status === "error" ? (
            <a className={styles.link} href={pageHref(month, property, page)}>
              Try again
            </a>
          ) : (
            <a className={styles.link} href={pageHref(month, null)}>
              View all your properties
            </a>
          )}
        </section>
      ) : (
        <>
          <section
            className={styles.panel}
            aria-labelledby="rental-income-total"
          >
            <div className={styles.sectionHeading}>
              <div>
                <h2 id="rental-income-total">Rent received</h2>
                <p className={styles.muted}>
                  {formatRentMonth(month)} ·{" "}
                  {selectedProperty?.label ??
                    (property ? "Selected property" : "All properties")}
                </p>
                <p className={styles.total}>
                  {formatRentAmount(report.totals.received)}
                </p>
              </div>
              <a
                className={styles.link}
                href={`${rentalIncomeExportPath}?${reportQuery(month, property)}`}
              >
                <Download size={16} aria-hidden="true" /> Download evidence CSV
              </a>
            </div>
            <dl className={styles.sources}>
              <div>
                <dt>Via Palpluss</dt>
                <dd>{formatRentAmount(report.totals.palpluss)}</dd>
              </div>
              <div>
                <dt>From rent ledger</dt>
                <dd>{formatRentAmount(report.totals.ledger)}</dd>
              </div>
            </dl>
          </section>

          {(report.totals.flagged > 0 ||
            report.totals.excluded > 0 ||
            report.totals.unresolved > 0) && (
            <section
              className={styles.panel}
              aria-labelledby="rental-income-review"
            >
              <h2 id="rental-income-review">Before you use these figures</h2>
              {report.totals.flagged > 0 && (
                <p className={styles.attention}>
                  {number.format(report.totals.flagged)}{" "}
                  {report.totals.flagged === 1
                    ? "payment needs"
                    : "payments need"}{" "}
                  review.
                </p>
              )}
              {report.totals.excluded > 0 && (
                <p className={styles.muted}>
                  {number.format(report.totals.excluded)}{" "}
                  {report.totals.excluded === 1
                    ? "confirmed rent record was"
                    : "confirmed rent records were"}{" "}
                  excluded.
                </p>
              )}
              {report.totals.unresolved > 0 && (
                <p className={styles.muted}>
                  {number.format(report.totals.unresolved)}{" "}
                  {report.totals.unresolved === 1
                    ? "unconfirmed rent record was"
                    : "unconfirmed rent records were"}{" "}
                  left out.
                </p>
              )}
            </section>
          )}

          {property ? (
            <RentalIncomeReview month={month} property={property} />
          ) : (
            <section className={styles.panel} aria-labelledby="worksheet-scope">
              <h2 id="worksheet-scope">Review by property</h2>
              <p className={styles.muted}>
                Choose a property to prepare its worksheet. Check which
                properties belong to the taxpayer before filing.
              </p>
              {activeProperties.length > 0 && (
                <details className={styles.propertyDetails}>
                  <summary>Rent received by property</summary>
                  <ul className={styles.properties}>
                    {activeProperties.map((item) => (
                      <li key={item.key}>
                        <Link
                          className={styles.link}
                          href={pageHref(month, item.key)}
                        >
                          {item.label}
                        </Link>
                        <strong>{formatRentAmount(item.received)}</strong>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          )}

          <section
            className={styles.panel}
            id="rental-income-receipts"
            aria-labelledby="worksheet-receipts"
          >
            <h2 id="worksheet-receipts">Recorded payments</h2>
            {report.rows.length > 0 ? (
              <ReceiptRows rows={report.rows} />
            ) : (
              <p className={styles.muted}>
                {report.count > 0
                  ? "No payments on this page."
                  : "No rent payments were recorded for this selection."}
              </p>
            )}
            {(page > 1 || hasNext) && (
              <nav className={styles.pages} aria-label="Payment pages">
                {page > 1 && (
                  <Link
                    className={styles.link}
                    href={`${pageHref(month, property, page - 1)}#rental-income-receipts`}
                  >
                    Previous
                  </Link>
                )}
                <span className={styles.muted}>Page {number.format(page)}</span>
                {hasNext && (
                  <Link
                    className={styles.link}
                    href={`${pageHref(month, property, page + 1)}#rental-income-receipts`}
                  >
                    Next
                  </Link>
                )}
              </nav>
            )}
          </section>

          <footer className={styles.footer}>
            <p className={styles.muted}>
              Review your records here, then file through KRA eRITS.
            </p>
            <a href={officialPortal} rel="noreferrer" className={styles.link}>
              Open KRA eRITS <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </footer>
        </>
      )}
    </article>
  );
}
