import type { FeatureFlagDefinition } from "@/lib/feature-flags/definitions";
import type { AdminFlag } from "@/lib/services/admin-feature-flags";
import {
  accountDataAvailability,
  rolloutAudience,
  rolloutDate,
  rolloutState,
} from "./feature-view";
import styles from "./features.module.css";

export function RolloutMeter({ percentage }: { percentage: number }) {
  return (
    <div className={styles.meter} aria-hidden="true">
      <svg viewBox="0 0 100 5" preserveAspectRatio="none" focusable="false">
        <rect width="100" height="5" className={styles.meterTrack} />
        <rect width={percentage} height="5" className={styles.meterValue} />
      </svg>
    </div>
  );
}

export function CurrentRollout({
  flag,
  definition,
}: {
  flag: AdminFlag;
  definition: FeatureFlagDefinition;
}) {
  const effective = flag.enabled ? flag.percentage : 0;
  const binary = definition.mode === "switch";
  return (
    <section className={styles.panel} aria-labelledby="current-rollout">
      <header>
        <h2 id="current-rollout">
          {binary ? "Current status" : "Current rollout"}
        </h2>
      </header>
      <div className={styles.currentValue}>
        {binary ? (
          <strong>{flag.enabled ? "On" : "Off"}</strong>
        ) : (
          <>
            <strong>{effective}%</strong>
            <span className={styles.state} data-live={effective > 0}>
              {rolloutState(flag.enabled, flag.percentage)}
            </span>
          </>
        )}
      </div>
      {!binary && <RolloutMeter percentage={effective} />}
      <p className={styles.muted}>
        {binary
          ? accountDataAvailability(flag.enabled)
          : rolloutAudience(flag.enabled, flag.percentage)}
      </p>
      {!binary && !flag.enabled && (
        <p className={styles.muted}>Saved rollout {flag.percentage}%</p>
      )}
      {flag.updatedAt && (
        <p className={styles.time}>
          Updated{" "}
          <time dateTime={flag.updatedAt}>{rolloutDate(flag.updatedAt)}</time>
        </p>
      )}
    </section>
  );
}
