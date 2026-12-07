"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { trackGrowth } from "@/lib/analytics/use-growth";
import { useOnboardingView } from "../../onboarding-measurement";
import { setProviderType } from "./actions";
import styles from "./provider-type.module.css";

type ProviderType = "individual" | "company";

const providerTypes = [
  {
    value: "individual",
    label: "Individual",
    description: "I offer services in my own name.",
  },
  {
    value: "company",
    label: "Registered business",
    description: "I offer services under the business name.",
  },
] as const;

const saveError = "We couldn’t create your provider account. Try again.";

export function ProviderTypeForm({ redirectTo }: { redirectTo: string }) {
  useOnboardingView("provider_type_view");
  const router = useRouter();
  const [providerType, setSelectedType] = useState<ProviderType | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    trackGrowth("onboarding", "provider_type_submit");
    if (!providerType) {
      trackGrowth("onboarding", "provider_type_validation_failed");
      return;
    }

    setSaving(true);
    setError(null);

    try {
      const result = await setProviderType(providerType);

      if (result.success || result.code === "already-set") {
        trackGrowth("onboarding", "provider_type_saved");
        router.replace(redirectTo);
        return;
      }

      trackGrowth("onboarding", "provider_type_unavailable");
      setError(result.error || saveError);
    } catch {
      trackGrowth("onboarding", "provider_type_unavailable");
      setError(saveError);
    }

    setSaving(false);
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <fieldset className={styles.choices} disabled={saving}>
        <legend className="sr-only">Provider account type</legend>
        {providerTypes.map(({ value, label, description }, index) => (
          <label key={value} className={styles.choice}>
            <input
              type="radio"
              name="providerType"
              value={value}
              aria-labelledby={value + "-label"}
              aria-describedby={value + "-description"}
              checked={providerType === value}
              onChange={() => {
                setSelectedType(value);
                setError(null);
              }}
              onInvalid={
                index === 0
                  ? () => {
                      // A missing choice invalidates both radios, so count this
                      // submit at only the first native validation event.
                      trackGrowth("onboarding", "provider_type_submit");
                      trackGrowth(
                        "onboarding",
                        "provider_type_validation_failed",
                      );
                    }
                  : undefined
              }
              required
            />
            <span className={styles.choiceText}>
              <span className={styles.choiceTitle} id={value + "-label"}>
                {label}
              </span>
              <span className={styles.description} id={value + "-description"}>
                {description}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      <div className={styles.actions}>
        <p className={styles.note}>Your provider profile will be public.</p>
        <button
          type="submit"
          className={styles.continueButton}
          aria-disabled={saving}
        >
          <span aria-live="polite">
            {saving ? "Creating account…" : "Create provider account"}
          </span>
        </button>
      </div>

      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}
