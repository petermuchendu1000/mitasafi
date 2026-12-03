import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { getProviderAnalytics, type AnalyticsRange } from "./actions";
import { AnalyticsDashboard } from "./AnalyticsDashboard";
import headerStyles from "../jobs/[id]/job-detail.module.css";
import styles from "./analytics.module.css";

export const metadata: Metadata = {
  title: "Analytics | MitaSafi Provider",
  robots: { index: false, follow: false },
};

const path = "/dashboard/provider/analytics";
const ranges = [3, 6] as const;

export default async function ProviderAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ months?: string | string[] }>;
}) {
  const { months } = await searchParams;
  const range: AnalyticsRange = months === "3" ? 3 : 6;
  const data = await getProviderAnalytics(range);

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
        </div>
        <nav className={styles.filters} aria-label="Reporting period">
          {ranges.map((value) => (
            <Link
              key={value}
              href={value === 6 ? path : `${path}?months=${value}`}
              aria-current={range === value ? "page" : undefined}
              prefetch={false}
            >
              {value} months
            </Link>
          ))}
        </nav>
      </header>
      {data ? (
        <AnalyticsDashboard data={data} />
      ) : (
        <section className={styles.panel}>
          <h2>Analytics unavailable</h2>
          <p className={styles.note}>
            Try again to load your performance data.
          </p>
          <form method="get" action={path}>
            {range === 3 && <input type="hidden" name="months" value="3" />}
            <button type="submit" className={styles.link}>
              Reload analytics
            </button>
          </form>
        </section>
      )}
    </article>
  );
}
