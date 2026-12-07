"use client";

import {
  useActionState,
  useEffect,
  useRef,
  useState,
  useTransition,
} from "react";
import { useRouter } from "next/navigation";
import { reviewDispute, type DisputeDecisionState } from "./actions";
import styles from "./case.module.css";

const initialState: DisputeDecisionState = { status: "idle", message: "" };

export function ReloadDisputeCase({ children }: { children: string }) {
  return (
    <button
      className={styles.secondary}
      type="button"
      onClick={() => window.location.reload()}
    >
      {children}
    </button>
  );
}

type DecisionProps = {
  id: string;
  version: string | null;
  status: "open" | "investigating";
};

export function DisputeDecision(props: DecisionProps) {
  const router = useRouter();
  const [revision, setRevision] = useState(0);
  const [refreshing, startRefresh] = useTransition();

  function reload() {
    startRefresh(() => {
      router.refresh();
      setRevision((value) => value + 1);
    });
  }

  return (
    <DecisionForm
      {...props}
      key={revision}
      onReload={reload}
      refreshing={refreshing}
    />
  );
}

function DecisionForm({
  id,
  version,
  status,
  onReload,
  refreshing,
}: DecisionProps & { onReload: () => void; refreshing: boolean }) {
  const [decision, setDecision] = useState<"resolve" | "close">("resolve");
  const [resolution, setResolution] = useState("");
  const [result, save, pending] = useActionState(
    reviewDispute.bind(null, id, version),
    initialState,
  );
  const feedback = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (result.message) feedback.current?.focus();
  }, [result]);

  return (
    <form
      action={save}
      className={styles.decision}
      aria-busy={pending || refreshing}
    >
      {status === "open" ? (
        <>
          <p>
            Start reviewing the report. The booking participants will see the
            status update.
          </p>
          <input type="hidden" name="decision" value="investigate" />
        </>
      ) : (
        <>
          <fieldset disabled={pending || result.status === "stale"}>
            <legend>Decision</legend>
            <label>
              <input
                type="radio"
                name="decision"
                value="resolve"
                checked={decision === "resolve"}
                onChange={() => setDecision("resolve")}
                required
              />
              Resolve with an outcome
            </label>
            <label>
              <input
                type="radio"
                name="decision"
                value="close"
                checked={decision === "close"}
                onChange={() => setDecision("close")}
                required
              />
              Close without further action
            </label>
          </fieldset>
          <label className={styles.message} htmlFor="dispute-resolution">
            Outcome for the customer and provider
            <textarea
              id="dispute-resolution"
              name="resolution"
              rows={4}
              maxLength={1000}
              required
              value={resolution}
              onChange={(event) => setResolution(event.target.value)}
              aria-describedby="dispute-resolution-hint"
            />
          </label>
          <small id="dispute-resolution-hint">
            Explain what was decided and what happens next. Saving will notify
            both parties.
          </small>
        </>
      )}
      {result.message && (
        <p
          ref={feedback}
          tabIndex={-1}
          role={result.status === "error" ? "alert" : "status"}
          className={styles.feedback}
        >
          {result.message}
        </p>
      )}
      {result.status === "stale" || result.status === "saved" ? (
        <button
          className={styles.secondary}
          type="button"
          onClick={onReload}
          disabled={refreshing}
        >
          {refreshing ? "Reloading…" : "Reload case"}
        </button>
      ) : (
        <button
          className={styles.primary}
          type="submit"
          disabled={pending || refreshing}
        >
          {pending
            ? "Saving…"
            : status === "open"
              ? "Start review"
              : decision === "resolve"
                ? "Resolve case"
                : "Close case"}
        </button>
      )}
    </form>
  );
}
