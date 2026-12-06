"use client";

import { useEffect, useRef, useState } from "react";
import {
  getAdminProviderHistory,
  type AdminProviderDecision,
} from "@/lib/services/admin-providers";
import styles from "./providers.module.css";

const decisionDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function ProviderAccountHistory({
  providerId,
  providerHeadingId,
}: {
  providerId: string;
  providerHeadingId: string;
}) {
  const [decisions, setDecisions] = useState<AdminProviderDecision[] | null>(
    null,
  );
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const inFlight = useRef(false);
  const focusIndex = useRef<number | null>(null);
  const disclosure = useRef<HTMLDetailsElement>(null);
  const summary = useRef<HTMLElement>(null);
  const list = useRef<HTMLOListElement>(null);

  useEffect(() => {
    if (focusIndex.current === null) return;
    if (disclosure.current?.open) {
      const next = list.current?.children.item(focusIndex.current);
      if (next instanceof HTMLElement) next.focus();
      else summary.current?.focus();
    }
    focusIndex.current = null;
  }, [decisions]);

  async function load(focusResult = false) {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);

    try {
      const result = await getAdminProviderHistory(providerId, page);
      if (result.error) {
        setError(true);
        return;
      }

      if (focusResult) focusIndex.current = decisions?.length ?? 0;
      setDecisions((current) => {
        if (!current) return result.items;
        const seen = new Set(current.map(({ id }) => id));
        return [...current, ...result.items.filter(({ id }) => !seen.has(id))];
      });
      setHasMore(result.hasMore);
      setPage(page + 1);
      setError(false);
    } catch {
      setError(true);
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  }

  return (
    <details
      ref={disclosure}
      className={styles.history}
      onToggle={(event) => {
        if (event.currentTarget.open && !decisions && !error) void load();
      }}
    >
      <summary ref={summary} aria-describedby={providerHeadingId}>
        Account history
      </summary>

      {loading && decisions === null && (
        <p className={styles.help} role="status">
          Loading account history…
        </p>
      )}
      {decisions?.length === 0 && !error && (
        <p className={styles.help}>No account decisions yet.</p>
      )}
      {decisions && decisions.length > 0 && (
        <ol
          ref={list}
          className={styles.historyList}
          aria-label="Account decisions"
          role="list"
        >
          {decisions.map((decision) => {
            const at = decision.at ? new Date(decision.at) : null;
            return (
              <li key={decision.id} tabIndex={-1}>
                <div className={styles.historyHeading}>
                  <p>
                    {decision.status === "suspended"
                      ? "Suspended"
                      : "Reactivated"}
                  </p>
                  <p className={styles.help}>
                    {at && Number.isFinite(at.getTime()) ? (
                      <time dateTime={decision.at ?? undefined}>
                        {decisionDate.format(at)}
                      </time>
                    ) : (
                      "Date unavailable"
                    )}
                  </p>
                </div>
                <p className={styles.historyReason}>
                  {decision.reason?.trim() || "Reason unavailable"}
                </p>
              </li>
            );
          })}
        </ol>
      )}
      {error && !loading && (
        <p className={styles.error} role="alert">
          Couldn’t load account history.
        </p>
      )}
      {(hasMore || error) && (
        <button
          className={`${styles.control} ${styles.historyButton}`}
          type="button"
          aria-disabled={loading || undefined}
          onClick={() => void load(true)}
        >
          {loading
            ? "Loading decisions…"
            : error
              ? "Try again"
              : "Load more decisions"}
        </button>
      )}
    </details>
  );
}
