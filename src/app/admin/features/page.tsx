import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, Columns2, Download } from "lucide-react";
import { featureFlags } from "@/lib/feature-flags/definitions";
import { getAdminFeatureFlag } from "@/lib/services/admin-feature-flags";
import { featureHref, rolloutState } from "./feature-view";
import { RolloutMeter } from "./CurrentRollout";
import styles from "./features.module.css";

export const metadata: Metadata = { title: "Feature flags | MitaSafi Admin" };

export default async function AdminFeaturesPage() {
  const flags = await Promise.all(
    featureFlags.map(async (definition) => {
      const result = await getAdminFeatureFlag(definition.key);
      return { definition, flag: result.kind === "found" ? result.flag : null };
    }),
  );

  return (
    <section className={styles.workspace} aria-labelledby="features-title">
      <header className={styles.heading}>
        <h1 id="features-title">Feature flags</h1>
        <p>Manage feature availability and rollouts.</p>
      </header>
      <ul className={styles.list} role="list" aria-label="Features">
        {flags.map(({ definition, flag }) => {
          const binary = definition.mode === "switch";
          const Icon = binary ? Download : Columns2;
          const percentage = flag?.enabled ? flag.percentage : 0;
          return (
            <li key={definition.key}>
              <Link
                href={featureHref(definition.key)}
                className={styles.flagRow}
                prefetch={false}
              >
                <Icon
                  className={styles.flagIcon}
                  size={23}
                  aria-hidden="true"
                />
                <div className={styles.rowCopy}>
                  <strong>{definition.name}</strong>
                  <span>{definition.surface}</span>
                </div>
                <div className={styles.rowState}>
                  <span className={styles.state} data-live={percentage > 0}>
                    {flag
                      ? rolloutState(flag.enabled, flag.percentage)
                      : "Unavailable"}
                  </span>
                  {flag && !binary && (
                    <>
                      <span className={styles.rowPercent}>
                        {percentage}% rollout
                      </span>
                      <RolloutMeter percentage={percentage} />
                    </>
                  )}
                </div>
                <ChevronRight
                  size={17}
                  className={styles.chevron}
                  aria-hidden="true"
                />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
