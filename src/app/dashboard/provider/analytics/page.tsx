import type { Metadata } from "next";
import Link from "next/link";
import { ArrowDownToLine, ArrowLeft } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getProviderAnalytics, parseAnalyticsPeriod, periods } from "./actions";
import { AnalyticsDashboard } from "./AnalyticsDashboard";
import headerStyles from "../jobs/[id]/job-detail.module.css";
import styles from "./analytics.module.css";

export const metadata: Metadata = {
  title: "Analytics | MitaSafi Provider",
  robots: { index: false, follow: false },
};

const path = "/dashboard/provider/analytics";

export default async function ProviderAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{
    days?: string | string[];
    months?: string | string[];
  }>;
}) {
  const { days, months } = await searchParams;
  const period = parseAnalyticsPeriod(days, months);
  const data = await getProviderAnalytics(period);

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.page}`}
      aria-labelledby="analytics-title"
    >
      <header className={`${headerStyles.heading} ${styles.heading}`}>
        <div>
          <Link href="/dashboard/provider" className={headerStyles.back}>
            <ArrowLeft size={17} aria-hidden="true" /> Dashboard
          </Link>
          <h1 id="analytics-title">Analytics</h1>
          <p>
            See how customers find your services and what happens after they
            book.
          </p>
        </div>
      </header>
      <div className={styles.controls}>
        <nav className={styles.filters} aria-label="Reporting period">
          {periods.map((value) => (
            <a
              key={value}
              href={`${path}?days=${value}`}
              aria-current={period === value ? "page" : undefined}
            >
              Last {value} days
            </a>
          ))}
        </nav>
        {data && (
          <a
            className={styles.link}
            href={`${path}/export?days=${period}`}
            download
          >
            <ArrowDownToLine size={16} aria-hidden="true" /> Download analytics
            CSV
          </a>
        )}
      </div>
      {data ? (
        <AnalyticsDashboard data={data} />
      ) : (
        <section className={styles.panel} role="status">
          <h2>Analytics unavailable</h2>
          <p className={styles.note}>
            Try again to load your performance data.
          </p>
          <form method="get" action={path}>
            <input type="hidden" name="days" value={period} />
            <button type="submit" className={styles.link}>
              Reload analytics
            </button>
          </form>
        </section>
      )}
    </article>
  );
}
