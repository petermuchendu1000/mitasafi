import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ArrowRight, ArrowUpRight } from "lucide-react";
import { providerComparisonFlag } from "@/lib/feature-flags/definitions";
import { getAdminFeatureFlag } from "@/lib/services/admin-feature-flags";
import { CurrentRollout } from "../CurrentRollout";
import { RolloutEditor } from "../RolloutEditor";
import {
  featureHref,
  featuresPath,
  rolloutDate,
  rolloutHistoryLabel,
} from "../feature-view";
import styles from "../features.module.css";

export const metadata: Metadata = { title: "Feature rollout | MitaSafi Admin" };

export default async function AdminFeaturePage({
  params,
}: {
  params: Promise<{ key: string }>;
}) {
  const { key } = await params;
  if (key !== providerComparisonFlag.key) notFound();
  const result = await getAdminFeatureFlag(key, true);

  return (
    <section className={styles.workspace} aria-labelledby="feature-title">
      <Link className={styles.link} href={featuresPath} prefetch={false}>
        <ArrowLeft size={17} aria-hidden="true" /> Feature flags
      </Link>
      <header className={styles.caseHeader}>
        <div className={styles.heading}>
          <h1 id="feature-title">{providerComparisonFlag.name}</h1>
          <p>{providerComparisonFlag.description}</p>
        </div>
        <Link
          className={styles.link}
          href={providerComparisonFlag.href}
          prefetch={false}
        >
          Open services browse <ArrowUpRight size={16} aria-hidden="true" />
        </Link>
      </header>

      {result.kind === "found" ? (
        <>
          <div className={styles.caseGrid}>
            <CurrentRollout flag={result.flag} />
            <RolloutEditor key={result.flag.revision} flag={result.flag} />
          </div>
          <section className={styles.panel} aria-labelledby="rollout-history">
            <h2 id="rollout-history">Rollout history</h2>
            {result.hasOlderChanges && (
              <p className={styles.muted}>Showing the latest 20 changes.</p>
            )}
            {result.changes === null ? (
              <p className={styles.muted} role="status">
                Couldn’t load rollout history.
              </p>
            ) : result.changes.length === 0 ? (
              <p className={styles.muted}>No changes recorded yet.</p>
            ) : (
              <ol className={styles.history} role="list">
                {result.changes.map((entry) => (
                  <li key={entry.id}>
                    <p className={styles.transition}>
                      <span>
                        {rolloutHistoryLabel(
                          entry.previous_enabled,
                          entry.previous_rollout,
                        )}
                      </span>
                      <span className={styles.srOnly}> changed to </span>
                      <ArrowRight size={15} aria-hidden="true" />
                      <strong>
                        {rolloutHistoryLabel(entry.enabled, entry.rollout)}
                      </strong>
                    </p>
                    <p>{entry.reason}</p>
                    {entry.created_at && (
                      <time dateTime={entry.created_at}>
                        {rolloutDate(entry.created_at)}
                      </time>
                    )}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </>
      ) : (
        <div className={styles.panel} role="status">
          <h2>
            {result.kind === "missing"
              ? "Rollout setup is unavailable"
              : "Couldn’t load the rollout"}
          </h2>
          <a className={styles.link} href={featureHref(key)}>
            Try again
          </a>
        </div>
      )}
    </section>
  );
}
