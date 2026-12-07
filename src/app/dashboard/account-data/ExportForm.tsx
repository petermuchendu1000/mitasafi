"use client";

import { useRef, useState, type FormEvent } from "react";
import { ChevronDown, Download } from "lucide-react";
import {
  accountDataEndpoint,
  accountDataLabels,
  type AccountDataSection,
} from "@/lib/account-data/options";
import styles from "./account-data.module.css";

type State =
  | "idle"
  | "working"
  | "downloaded"
  | "signed_out"
  | "disabled"
  | "too_large"
  | "busy"
  | "invalid"
  | "error";

const statusMessages: Record<State, string> = {
  idle: "",
  working: "Preparing your file…",
  downloaded: "Download started. Check your downloads for the JSON file.",
  signed_out: "Your session expired. Sign in again to download your data.",
  disabled: "Downloads are currently unavailable. Return to Settings.",
  too_large:
    "This selection is too large. Try one section at a time or choose a shorter date range.",
  busy: "You’ve made several downloads. Wait a minute and try again.",
  invalid: "Check your selection and dates, then try again.",
  error: "We couldn’t prepare the file. Try again in a moment.",
};

export function ExportForm({
  available,
  today,
  signIn,
}: {
  available: AccountDataSection[];
  today: string;
  signIn: string;
}) {
  const [selected, setSelected] = useState(available);
  const [state, setState] = useState<State>("idle");
  const busy = useRef(false);
  const working = state === "working";
  const issue =
    state !== "idle" && state !== "working" && state !== "downloaded";

  async function download(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current || !selected.length) return;
    const form = new FormData(event.currentTarget);
    const from = String(form.get("from") ?? "");
    const to = String(form.get("to") ?? "");
    if (from && to && from > to) {
      setState("invalid");
      return;
    }

    busy.current = true;
    setState("working");
    try {
      const response = await fetch(accountDataEndpoint, {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sections: selected,
          from: from || undefined,
          to: to || undefined,
        }),
        signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) {
        setState(
          response.status === 401
            ? "signed_out"
            : response.status === 404
              ? "disabled"
              : response.status === 413
                ? "too_large"
                : response.status === 429
                  ? "busy"
                  : response.status === 400
                    ? "invalid"
                    : "error",
        );
        return;
      }
      if (
        !response.headers.get("content-type")?.startsWith("application/json") ||
        !response.headers.get("content-disposition")?.startsWith("attachment;")
      ) {
        setState("error");
        return;
      }

      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `mitasafi-account-data-${today}.json`;
      document.body.append(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setState("downloaded");
    } catch {
      setState("error");
    } finally {
      busy.current = false;
    }
  }

  return (
    <form className={styles.card} onSubmit={download} aria-busy={working}>
      <fieldset disabled={working} className={styles.fieldset}>
        <legend>Choose what to download</legend>
        <div className={styles.sections}>
          {available.map((key) => (
            <label key={key} className={styles.option}>
              <input
                type="checkbox"
                checked={selected.includes(key)}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setSelected((current) =>
                    checked
                      ? [...current, key]
                      : current.filter((value) => value !== key),
                  );
                  setState("idle");
                }}
              />
              <span>
                <strong>{accountDataLabels[key].title}</strong>
                <span>{accountDataLabels[key].detail}</span>
              </span>
            </label>
          ))}
        </div>
        <details className={styles.dates}>
          <summary>
            Filter by activity date <ChevronDown size={17} aria-hidden="true" />
          </summary>
          <p>
            Leave dates blank to include all activity. Dates use Kenya time.
            Your profile and current settings are included when selected.
          </p>
          <div className={styles.range}>
            <label>
              From{" "}
              <input
                type="date"
                name="from"
                min="0001-01-01"
                max={today}
                onChange={() => setState("idle")}
              />
            </label>
            <label>
              To{" "}
              <input
                type="date"
                name="to"
                min="0001-01-01"
                max={today}
                onChange={() => setState("idle")}
              />
            </label>
          </div>
        </details>
        <div className={styles.submitRow}>
          <button
            type="submit"
            className={styles.download}
            disabled={!selected.length || working}
          >
            <Download size={18} aria-hidden="true" />{" "}
            {working ? "Preparing download…" : "Download JSON"}
          </button>
          <p>
            {selected.length
              ? "A file you can open or import elsewhere."
              : "Select at least one section."}
          </p>
        </div>
      </fieldset>
      <p
        role="status"
        aria-live="polite"
        className={issue ? styles.issue : styles.feedback}
      >
        {statusMessages[state]}
      </p>
      {state === "signed_out" && (
        <a href={signIn} className={styles.link}>
          Sign in again
        </a>
      )}
    </form>
  );
}
