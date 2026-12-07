"use client";

import { useActionState, useState } from "react";
import { Save } from "lucide-react";
import type { AdminFlag } from "@/lib/services/admin-feature-flags";
import { changeRollout } from "./actions";
import { featureHref, rolloutAudience, rolloutState } from "./feature-view";
import styles from "./features.module.css";

const presets = [0, 10, 25, 50, 100];

export function RolloutEditor({ flag }: { flag: AdminFlag }) {
  const [enabled, setEnabled] = useState(flag.enabled);
  const [percentage, setPercentage] = useState(String(flag.percentage));
  const [reason, setReason] = useState("");
  const [state, action, pending] = useActionState(
    changeRollout.bind(null, flag.key, flag.revision),
    {},
  );
  const value =
    /^\d{1,3}$/.test(percentage) && Number(percentage) <= 100
      ? Number(percentage)
      : null;
  const changed =
    value !== null && (value !== flag.percentage || enabled !== flag.enabled);
  const showEffect = changed || value === null;

  return (
    <section className={styles.panel} aria-labelledby="edit-rollout">
      <header>
        <h2 id="edit-rollout">Change rollout</h2>
        <p>
          Changes apply the next time visitors load the services browse page.
        </p>
      </header>
      <form action={action} className={styles.form} aria-busy={pending}>
        <fieldset disabled={pending || state.stale} className={styles.fields}>
          <label className={styles.switchRow}>
            <span>Feature enabled</span>
            <span className={styles.switchControl}>
              <input
                type="checkbox"
                name="enabled"
                value="yes"
                role="switch"
                checked={enabled}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <i aria-hidden="true" />
            </span>
          </label>

          <div className={styles.field}>
            <label htmlFor="rollout-percentage">Rollout percentage</label>
            <div className={styles.percentInput}>
              <input
                id="rollout-percentage"
                name="percentage"
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                step={1}
                required
                value={percentage}
                onChange={(event) => setPercentage(event.target.value)}
                aria-describedby={showEffect ? "rollout-effect" : undefined}
              />
              <span aria-hidden="true">%</span>
            </div>
            <div
              className={styles.presets}
              role="group"
              aria-label="Rollout presets"
            >
              {presets.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  aria-pressed={value === preset}
                  onClick={() => setPercentage(String(preset))}
                >
                  {preset}%
                </button>
              ))}
            </div>
          </div>

          <div
            id="rollout-effect"
            className={showEffect ? styles.effect : styles.srOnly}
            aria-live="polite"
            aria-atomic="true"
          >
            {showEffect && (
              <>
                <strong>
                  {value === null
                    ? "Choose a percentage"
                    : rolloutState(enabled, value)}
                </strong>
                {value !== null && <p>{rolloutAudience(enabled, value)}</p>}
              </>
            )}
          </div>

          <div className={styles.field}>
            <label htmlFor="rollout-reason">Reason for change</label>
            <input
              id="rollout-reason"
              name="reason"
              maxLength={300}
              required
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
          </div>

          {!state.stale && (
            <button
              className={styles.primary}
              type="submit"
              disabled={!changed || pending}
            >
              <Save size={16} aria-hidden="true" />{" "}
              {pending ? "Saving…" : "Save changes"}
            </button>
          )}
        </fieldset>
        {state.error && (
          <p className={styles.error} role="alert">
            {state.error}
          </p>
        )}
        {state.stale && (
          <a className={styles.link} href={featureHref(flag.key)}>
            Reload rollout
          </a>
        )}
      </form>
    </section>
  );
}
