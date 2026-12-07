import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Columns2 } from "lucide-react";
import { providerComparisonFlag } from "@/lib/feature-flags/definitions";
import { getAdminFeatureFlag } from "@/lib/services/admin-feature-flags";
import { featureHref, featuresPath, rolloutState } from "./feature-view";
import { RolloutMeter } from "./CurrentRollout";
import styles from "./features.module.css";

export const metadata: Metadata = { title: "Feature flags | MitaSafi Admin" };

export default async function AdminFeaturesPage() {
  const result = await getAdminFeatureFlag(providerComparisonFlag.key);
  const flag = result.kind === "found" ? result.flag : null;

  return (
    <section className={styles.workspace} aria-labelledby="features-title">
      <header className={styles.heading}>
        <h1 id="features-title">Feature flags</h1>
        <p>Control who can see features connected to a rollout.</p>
      </header>
      {flag ? (
        <ul className={styles.list} role="list" aria-label="Feature rollouts">
          <li>
            <Link
              href={featureHref(flag.key)}
              className={styles.flagRow}
              prefetch={false}
            >
              <Columns2
                className={styles.flagIcon}
                size={23}
                aria-hidden="true"
              />
              <div className={styles.rowCopy}>
                <strong>{providerComparisonFlag.name}</strong>
                <span>Services browse</span>
              </div>
              <div className={styles.rowState}>
                <span
                  className={styles.state}
                  data-live={flag.enabled && flag.percentage > 0}
                >
                  {rolloutState(flag.enabled, flag.percentage)}
                </span>
                <span className={styles.rowPercent}>
                  {flag.enabled ? flag.percentage : 0}% rollout
                </span>
                <RolloutMeter percentage={flag.enabled ? flag.percentage : 0} />
              </div>
              <ChevronRight
                size={17}
                className={styles.chevron}
                aria-hidden="true"
              />
            </Link>
          </li>
        </ul>
      ) : (
        <div className={styles.panel} role="status">
          <h2>
            {result.kind === "missing"
              ? "Rollout setup is unavailable"
              : "Couldn’t load feature flags"}
          </h2>
          <a className={styles.link} href={featuresPath}>
            Try again
          </a>
        </div>
      )}
    </section>
  );
}
