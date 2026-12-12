"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import type { RepairCompletionResponse } from "@/lib/repairs/completion";
import { respondToRepairCompletion } from "./repair-completion-actions";

export interface TenantRepairCompletion {
  version: string;
  response: RepairCompletionResponse | null;
}

const secondaryButton =
  "min-h-11 rounded-lg border border-gray-300 px-3 text-sm font-semibold text-gray-900 hover:border-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-50";
const primaryButton =
  "action-primary min-h-11 rounded-lg px-3 text-sm font-semibold disabled:opacity-50";

export function RepairCompletion({
  requestId,
  leaseId,
  completion,
  canRespond,
  alreadyClosed,
}: {
  requestId: string;
  leaseId: string;
  completion: TenantRepairCompletion;
  canRespond: boolean;
  alreadyClosed: boolean;
}) {
  const router = useRouter();
  const headingId = useId();
  const consequenceId = useId();
  const fixedButton = useRef<HTMLButtonElement>(null);
  const attentionButton = useRef<HTMLButtonElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const reloadButton = useRef<HTMLButtonElement>(null);
  const receipt = useRef<HTMLParagraphElement>(null);
  const inFlight = useRef(false);
  const returnFocus = useRef<RepairCompletionResponse | null>(null);
  const [choice, setChoice] = useState<RepairCompletionResponse | null>(null);
  const [saved, setSaved] = useState<RepairCompletionResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloading, startReload] = useTransition();
  const [error, setError] = useState<{ text: string; reload?: true }>();
  const response = completion.response ?? saved;
  const canChoose = canRespond && !response && !error?.reload;
  const confirmFixed = alreadyClosed ? "Confirm it’s fixed" : "Close repair";
  const fixedConsequence = alreadyClosed
    ? "This confirms the repair is fixed and notifies your landlord."
    : "This closes the repair and notifies your landlord.";

  useEffect(() => {
    if (saved) receipt.current?.focus({ preventScroll: true });
  }, [saved]);

  useEffect(() => {
    if (error?.reload) reloadButton.current?.focus({ preventScroll: true });
  }, [error?.reload]);

  useEffect(() => {
    if (choice) {
      confirmButton.current?.focus({ preventScroll: true });
    } else if (returnFocus.current) {
      const button =
        returnFocus.current === "fixed" ? fixedButton : attentionButton;
      returnFocus.current = null;
      button.current?.focus({ preventScroll: true });
    }
  }, [choice]);

  function cancel() {
    returnFocus.current = choice;
    setChoice(null);
    setError(undefined);
  }

  async function respond() {
    if (!choice || !canChoose || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await respondToRepairCompletion({
        requestId,
        leaseId,
        completionVersion: completion.version,
        response: choice,
      });
      if (result.success) {
        setSaved(result.response);
        setChoice(null);
        router.refresh();
      } else {
        setError({
          text: result.error,
          reload: result.reason !== "unavailable" ? true : undefined,
        });
      }
    } catch {
      setError({ text: "We couldn’t save your response. Try again." });
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <section
      aria-labelledby={headingId}
      aria-busy={busy || reloading}
      className="mt-3 space-y-2 border-t border-gray-200 pt-3 text-sm"
    >
      <h3 id={headingId} className="font-semibold text-gray-900">
        {response ? "Repair outcome" : "Is the repair fixed?"}
      </h3>
      {response && (
        <p
          ref={receipt}
          tabIndex={-1}
          role="status"
          className="font-medium text-gray-800 focus:outline-none"
        >
          {response === "fixed" ? "Confirmed fixed" : "Reopened for follow-up"}
        </p>
      )}
      {canChoose &&
        (choice ? (
          <>
            <p id={consequenceId} className="text-gray-700">
              {choice === "fixed"
                ? fixedConsequence
                : "This reopens the repair and notifies your landlord."}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                ref={confirmButton}
                type="button"
                disabled={busy}
                aria-describedby={consequenceId}
                className={primaryButton}
                onClick={() => void respond()}
              >
                {busy
                  ? "Saving response…"
                  : choice === "fixed"
                    ? confirmFixed
                    : "Reopen repair"}
              </button>
              <button
                type="button"
                disabled={busy}
                className={secondaryButton}
                onClick={cancel}
              >
                Cancel
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              ref={fixedButton}
              type="button"
              className={primaryButton}
              onClick={() => setChoice("fixed")}
            >
              Yes, it’s fixed
            </button>
            <button
              ref={attentionButton}
              type="button"
              className={secondaryButton}
              onClick={() => setChoice("needs_attention")}
            >
              Still needs attention
            </button>
          </div>
        ))}
      {error && (
        <div className="space-y-1">
          <p role="alert" className="text-red-700">
            {error.text}
          </p>
          {error.reload && (
            <button
              ref={reloadButton}
              type="button"
              className={secondaryButton}
              disabled={reloading}
              onClick={() =>
                startReload(() => {
                  router.refresh();
                  setChoice(null);
                  setError(undefined);
                })
              }
            >
              {reloading ? "Reloading…" : "Reload repair"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
