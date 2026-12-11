import type { z } from "zod";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { formatLeaseDepositAmount } from "@/lib/landlord/lease-deposits";
import styles from "../deposit-refund-sources/refund-sources.module.css";
import {
  caseStateLabels,
  refundCaseFilter,
  refundCaseHref,
  refundCasePageSize,
  type RefundCaseFilter,
  type refundCaseList,
} from "./case-view";
import evidenceStyles from "./evidence.module.css";

const filterLabels: Record<RefundCaseFilter, string> = {
  open: "Open cases",
  closed: "Closed cases",
  all: "All cases",
};

export default function RefundCases({
  report,
  filter,
  page,
  href,
}: {
  report: z.infer<typeof refundCaseList> | null;
  filter: RefundCaseFilter;
  page: number;
  href: (page: number, filter: RefundCaseFilter) => string;
}) {
  const next =
    report && page * refundCasePageSize < report.count && page < 40_001;
  return (
    <section className={styles.section} aria-labelledby="refund-cases-title">
      <h2 id="refund-cases-title">Refund exception cases</h2>
      <nav
        aria-label="Filter refund cases"
        className={evidenceStyles.caseFilters}
      >
        {refundCaseFilter.options.map((value) => (
          <Link
            key={value}
            href={href(1, value)}
            className={styles.link}
            aria-current={value === filter ? "page" : undefined}
          >
            {filterLabels[value]}
          </Link>
        ))}
      </nav>
      {!report ? (
        <div>
          <p>Couldn’t load refund cases.</p>
          <a href={href(page, filter)} className={styles.link}>
            Try cases again
          </a>
        </div>
      ) : (
        <>
          {report.rows.length ? (
            <ul className={styles.rows}>
              {report.rows.map((item) => (
                <li key={item.authorization_id}>
                  <Link
                    href={refundCaseHref(item.authorization_id)}
                    className={styles.row}
                  >
                    <div>
                      <strong>{item.reference}</strong>
                      <span>
                        {formatLeaseDepositAmount(item.amount, item.currency)}
                      </span>
                    </div>
                    <span>{caseStateLabels[item.state]}</span>
                    <ArrowRight size={16} aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>No refund cases match this view.</p>
          )}
          {(page > 1 || next) && (
            <nav
              aria-label="Refund case pages"
              className={evidenceStyles.pager}
            >
              {page > 1 && (
                <Link className={styles.link} href={href(page - 1, filter)}>
                  <ArrowLeft size={15} aria-hidden="true" /> Previous
                </Link>
              )}
              <span>Page {page}</span>
              {next && (
                <Link className={styles.link} href={href(page + 1, filter)}>
                  Next <ArrowRight size={15} aria-hidden="true" />
                </Link>
              )}
            </nav>
          )}
        </>
      )}
    </section>
  );
}
