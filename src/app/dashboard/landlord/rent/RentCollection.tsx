"use client";

import Link from "next/link";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Phone,
  Search,
} from "lucide-react";
import { useState } from "react";
import type { ReactNode } from "react";
import type { RentOverview, RentRow } from "./rent-overview";
import { landlordDepositsPath } from "@/lib/landlord/lease-deposits";
import { rentBillAmounts } from "@/lib/landlord/rent-billing";
import {
  leaseTiming,
  phoneLink,
  rentAmount,
  rentDate,
  rentTotals,
} from "./rent-overview-view";
import { RentTrend } from "./RentTrend";
import styles from "./rent-overview.module.css";

const paymentsHref = "/dashboard/landlord/reconcile";
const deliveryHref = "/dashboard/landlord/rent/updates";
const plansHref = "/dashboard/landlord/rent/payment-plans";
const utilitiesHref = "/dashboard/landlord/rent/utilities";
const taxInvoicesHref = "/dashboard/landlord/rent/tax-invoices";
const propertiesHref = "/dashboard/landlord/buildings";
const reportsHref = "/dashboard/landlord/reports";
const rentalIncomeHref = "/dashboard/landlord/reports/rental-income";
const pageSize = 20;
const standalone = "standalone";
const missingCurrency = "missing";

const statusLabels: Record<RentRow["status"], string> = {
  paid: "Paid",
  partial: "Part paid",
  upcoming: "Upcoming",
  due: "Due",
  late: "Overdue",
};

const filters = {
  all: "All",
  outstanding: "Still to pay",
  late: "Overdue",
  paid: "Paid",
} as const;

type Filter = keyof typeof filters;

function matchesFilter(row: RentRow, filter: Filter) {
  switch (filter) {
    case "all":
      return true;
    case "outstanding":
      return row.balance > 0;
    case "late":
      return row.status === "late";
    case "paid":
      return row.status === "paid";
  }
}

function LeaseRow({ row, asOf }: { row: RentRow; asOf: string }) {
  const { currency } = row;
  const timing = leaseTiming(row, asOf);
  const telephone = phoneLink(row.tenantPhone);
  const statementHref = row.tenantId
    ? `/dashboard/landlord/tenants/${row.tenantId}/statement?${new URLSearchParams({ lease: row.leaseId })}`
    : null;
  const home = [
    `Unit ${row.unitNumber}`,
    row.buildingName,
    row.leaseEnded && "Lease ended",
  ]
    .filter(Boolean)
    .join(" · ");
  const amounts = rentBillAmounts(row.due, row.paid, row.creditApplied);
  return (
    <li className={styles.leaseRow}>
      <div className={styles.leaseIdentity}>
        <h3>{row.tenantName}</h3>
        <p>{home}</p>
        <div className={styles.leaseStatus}>
          <span className={styles.badge} data-status={row.status}>
            {statusLabels[row.status]}
          </span>
          {timing && <span>{timing}</span>}
        </div>
      </div>
      <dl className={styles.rowAmounts}>
        <div>
          <dt>Total rent</dt>
          <dd>{rentAmount(row.due, currency)}</dd>
        </div>
        <div>
          <dt>Paid toward rent</dt>
          <dd>{rentAmount(amounts.paidTowardRent, currency)}</dd>
        </div>
        <div>
          <dt>Still to pay</dt>
          <dd data-overdue={row.status === "late" || undefined}>
            {rentAmount(row.balance, currency)}
          </dd>
        </div>
        {amounts.creditApplied > 0 && (
          <div className={styles.rowCredit}>
            <dt>Credit applied</dt>
            <dd>{rentAmount(amounts.creditApplied, currency)}</dd>
          </div>
        )}
        {amounts.overpayment > 0 && (
          <div className={styles.rowCredit}>
            <dt>Overpayment recorded</dt>
            <dd>{rentAmount(amounts.overpayment, currency)}</dd>
          </div>
        )}
      </dl>
      {(statementHref || telephone) && (
        <div className={styles.rowActions}>
          {statementHref && (
            <Link
              href={statementHref}
              className={styles.textLink}
              aria-label={`View statement for ${row.tenantName}, unit ${row.unitNumber}`}
            >
              View statement <ArrowRight aria-hidden="true" size={15} />
            </Link>
          )}
          {telephone && (
            <a
              className={styles.iconAction}
              href={telephone}
              aria-label={`Call ${row.tenantName}`}
            >
              <Phone size={17} aria-hidden="true" />
            </a>
          )}
        </div>
      )}
    </li>
  );
}

export function RentCollection({
  report,
  billingSetup,
}: {
  report: RentOverview;
  billingSetup?: ReactNode;
}) {
  const [property, setProperty] = useState("all");
  const [preferredCurrency, setPreferredCurrency] = useState("KES");
  const [filter, setFilter] = useState<Filter>("outstanding");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);

  const scopes = [...report.rows, ...report.history, ...report.deposits];
  const propertyOptions = scopes.some((row) => !row.buildingId)
    ? [...report.properties, { id: standalone, name: "Standalone units" }]
    : report.properties;
  const withinProperty = (row: { buildingId: string | null }) =>
    property === "all" || (row.buildingId ?? standalone) === property;
  const currencies = Array.from(
    new Set(
      scopes
        .filter(withinProperty)
        .map((row) => row.currency ?? missingCurrency),
    ),
  ).sort(
    (first, second) =>
      Number(first === missingCurrency) - Number(second === missingCurrency) ||
      first.localeCompare(second),
  );
  const currencyKey = currencies.includes(preferredCurrency)
    ? preferredCurrency
    : currencies[0];
  const currency =
    currencyKey && currencyKey !== missingCurrency ? currencyKey : null;
  const inScope = (row: {
    buildingId: string | null;
    currency: string | null;
  }) =>
    withinProperty(row) && (row.currency ?? missingCurrency) === currencyKey;
  const rows = report.rows.filter(inScope);
  const history = report.history.filter(inScope);
  const held =
    report.deposits
      .filter(inScope)
      .reduce((total, row) => total + Math.round(row.amount * 100), 0) / 100;
  const totals = rentTotals(rows);

  const search = query.trim().toLowerCase();
  const matchingRows = search
    ? rows.filter((row) =>
        [row.tenantName, row.unitNumber, row.buildingName].some((word) =>
          word?.toLowerCase().includes(search),
        ),
      )
    : rows;
  const visible = matchingRows.filter((row) => matchesFilter(row, filter));
  const pages = Math.max(1, Math.ceil(visible.length / pageSize));
  const currentPage = Math.min(page, pages);
  const firstRow = (currentPage - 1) * pageSize;
  const currentRows = visible.slice(firstRow, firstRow + pageSize);
  const lateCount = rows.filter((row) => row.status === "late").length;
  const hasRentData = rows.length > 0;
  const unissuedBills = report.unissuedCurrentBills ?? 0;
  const showing = currentRows.length
    ? `Showing ${firstRow + 1}–${firstRow + currentRows.length} of ${visible.length}`
    : "";

  return (
    <div className={styles.page}>
      <div className={styles.pageHeader}>
        <div>
          <h1>Rent overview</h1>
          <p>
            {report.periodLabel} · As of{" "}
            <time dateTime={report.asOf}>{rentDate(report.asOf)}</time>
          </p>
        </div>
        <Link href={paymentsHref} className={styles.textLink}>
          Rent payments <ArrowUpRight aria-hidden="true" size={16} />
        </Link>
      </div>

      {billingSetup}

      {unissuedBills > 0 && (
        <section
          className={styles.panel}
          aria-labelledby="unissued-rent-heading"
        >
          <h2 id="unissued-rent-heading">
            {unissuedBills === 1
              ? "1 lease needs a rent bill"
              : `${unissuedBills} leases need rent bills`}
          </h2>
          <p className={styles.muted}>
            The totals cover issued bills. Check the lease dates and unit
            currency for any missing bill.
          </p>
          <Link className={styles.textLink} href="/dashboard/landlord/leases">
            View leases <ArrowRight aria-hidden="true" size={15} />
          </Link>
        </section>
      )}

      {(propertyOptions.length > 0 || currencies.length > 1) && (
        <section className={styles.scope} aria-label="Rent overview filters">
          {propertyOptions.length > 0 && (
            <div>
              <label htmlFor="rent-property">Property</label>
              <select
                id="rent-property"
                value={property}
                onChange={(event) => {
                  setProperty(event.target.value);
                  setPage(1);
                }}
              >
                <option value="all">All properties</option>
                {propertyOptions.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.name}
                  </option>
                ))}
              </select>
            </div>
          )}
          {currencies.length > 1 && (
            <div>
              <label htmlFor="rent-currency">Currency</label>
              <select
                id="rent-currency"
                value={currencyKey}
                onChange={(event) => {
                  setPreferredCurrency(event.target.value);
                  setPage(1);
                }}
              >
                {currencies.map((option) => (
                  <option key={option} value={option}>
                    {option === missingCurrency ? "Currency missing" : option}
                  </option>
                ))}
              </select>
            </div>
          )}
        </section>
      )}

      {currency === null && currencyKey === missingCurrency && (
        <section className={styles.panel} aria-label="Currency missing">
          <h2>Currency missing</h2>
          <p className={styles.muted}>
            Set the currency on these units to see their totals.
          </p>
          <Link href={propertiesHref} className={styles.textLink}>
            View properties <ArrowRight aria-hidden="true" size={15} />
          </Link>
        </section>
      )}

      {hasRentData && currency && (
        <section
          className={styles.panel}
          aria-label="This month’s rent summary"
        >
          <dl className={styles.metrics}>
            <div>
              <dt>Still to pay</dt>
              <dd>{rentAmount(totals.remaining, currency)}</dd>
            </div>
            <div data-overdue={lateCount > 0 || undefined}>
              <dt>Overdue</dt>
              <dd>{rentAmount(totals.overdue, currency)}</dd>
              {lateCount > 0 && (
                <dd className={styles.metricContext}>
                  {lateCount} {lateCount === 1 ? "lease" : "leases"} past the
                  grace period
                </dd>
              )}
            </div>
            <div>
              <dt>Total rent</dt>
              <dd>{rentAmount(totals.expected, currency)}</dd>
            </div>
            <div>
              <dt>Paid toward rent</dt>
              <dd>{rentAmount(totals.paid, currency)}</dd>
            </div>
          </dl>
          {totals.creditApplied > 0 && (
            <p className={styles.panelNote}>
              Credit applied {rentAmount(totals.creditApplied, currency)}
            </p>
          )}
          {totals.availableCredit > 0 && (
            <p className={styles.panelNote}>
              Credit available on these leases{" "}
              {rentAmount(totals.availableCredit, currency)}
            </p>
          )}
          {totals.heldCredit > 0 && (
            <p className={styles.panelNote}>
              Credit under review {rentAmount(totals.heldCredit, currency)}
            </p>
          )}
          {totals.overpayment > 0 && (
            <p className={styles.panelNote}>
              Overpayments recorded {rentAmount(totals.overpayment, currency)}
            </p>
          )}
        </section>
      )}

      <section className={styles.panel} aria-labelledby="rent-leases-heading">
        <div className={styles.sectionHeader}>
          <h2 id="rent-leases-heading">Leases this month</h2>
          {hasRentData && (
            <span className={styles.muted}>
              {rows.length} {rows.length === 1 ? "lease" : "leases"}
            </span>
          )}
        </div>
        {hasRentData && (
          <>
            <div className={styles.search}>
              <Search aria-hidden="true" size={18} />
              <input
                type="search"
                aria-label="Search by tenant or unit"
                placeholder="Search by tenant or unit"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(1);
                }}
              />
            </div>
            <div
              className={styles.filters}
              aria-label="Payment status"
              role="group"
            >
              {(Object.keys(filters) as Filter[]).map((option) => (
                <button
                  className={styles.filter}
                  type="button"
                  aria-pressed={filter === option}
                  key={option}
                  onClick={() => {
                    setFilter(option);
                    setPage(1);
                  }}
                >
                  {filters[option]}{" "}
                  <span aria-hidden="true">
                    {
                      matchingRows.filter((row) => matchesFilter(row, option))
                        .length
                    }
                  </span>
                </button>
              ))}
            </div>
          </>
        )}
        {currentRows.length > 0 ? (
          <ul className={styles.leaseList}>
            {currentRows.map((row) => (
              <LeaseRow key={row.leaseId} row={row} asOf={report.asOf} />
            ))}
          </ul>
        ) : (
          <div className={styles.empty}>
            <h3>
              {hasRentData
                ? search
                  ? "No matching leases"
                  : filter === "outstanding"
                    ? "No rent left to pay"
                    : filter === "late"
                      ? "No overdue rent"
                      : "No paid leases"
                : "No leases to show this month"}
            </h3>
            {search ? (
              <button
                type="button"
                className={styles.textLink}
                onClick={() => {
                  setQuery("");
                  setPage(1);
                }}
              >
                Clear search
              </button>
            ) : hasRentData && filter !== "all" ? (
              <button
                type="button"
                className={styles.textLink}
                onClick={() => {
                  setFilter("all");
                  setPage(1);
                }}
              >
                Show all leases
              </button>
            ) : (
              !hasRentData && (
                <Link
                  className={styles.textLink}
                  href="/dashboard/landlord/leases"
                >
                  View leases <ArrowRight aria-hidden="true" size={15} />
                </Link>
              )
            )}
          </div>
        )}
        {visible.length > pageSize && (
          <nav aria-label="Lease pages" className={styles.pagination}>
            <button
              type="button"
              className={styles.iconAction}
              aria-label="Previous page"
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
            >
              <ChevronLeft aria-hidden="true" size={20} />
            </button>
            <span className={styles.muted} role="status">
              {showing}
            </span>
            <button
              type="button"
              className={styles.iconAction}
              aria-label="Next page"
              disabled={currentPage >= pages}
              onClick={() => setPage(currentPage + 1)}
            >
              <ChevronRight aria-hidden="true" size={20} />
            </button>
          </nav>
        )}
      </section>

      {currency && <RentTrend rows={history} currency={currency} />}
      <footer className={styles.footer}>
        {currency && held > 0 && (
          <p>
            Deposits held <strong>{rentAmount(held, currency)}</strong>
          </p>
        )}
        <Link className={styles.textLink} href={deliveryHref}>
          Notice delivery <ArrowRight aria-hidden="true" size={15} />
        </Link>
        <Link className={styles.textLink} href={plansHref}>
          Payment plans <ArrowRight aria-hidden="true" size={15} />
        </Link>
        <Link className={styles.textLink} href={utilitiesHref}>
          Utility invoices <ArrowRight aria-hidden="true" size={15} />
        </Link>
        <Link className={styles.textLink} href={landlordDepositsPath}>
          Security deposits <ArrowRight aria-hidden="true" size={15} />
        </Link>
        <Link className={styles.textLink} href={taxInvoicesHref}>
          Tax invoices <ArrowRight aria-hidden="true" size={15} />
        </Link>
        <Link className={styles.textLink} href={rentalIncomeHref}>
          Rental income worksheet <ArrowRight aria-hidden="true" size={15} />
        </Link>
        <Link className={styles.textLink} href={reportsHref}>
          View reports <ArrowRight aria-hidden="true" size={15} />
        </Link>
      </footer>
    </div>
  );
}
