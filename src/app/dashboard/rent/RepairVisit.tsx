"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { repairSlotLabel } from "@/lib/landlord/repair-workflow";
import type { RepairVisitResponse } from "@/lib/repairs/visit";
import { respondToRepairVisit } from "./repair-visit-actions";
import { formatRentDate } from "./rent-display";

export interface TenantVisitResponse {
  version: string;
  response: RepairVisitResponse | null;
}

const retryText = "We couldn’t save your response. Try again.";
const secondaryButton =
  "min-h-11 rounded-lg border border-gray-300 px-3 text-sm font-semibold text-gray-900 hover:border-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-50";

export function RepairVisit({
  requestId,
  leaseId,
  date,
  slot,
  visit,
  canRespond,
}: {
  requestId: string;
  leaseId: string;
  date: string;
  slot: string | null;
  visit?: TenantVisitResponse;
  canRespond: boolean;
}) {
  const router = useRouter();
  const headingId = useId();
  const instructionsId = useId();
  const responseLabel = useRef<HTMLParagraphElement>(null);
  const reload = useRef<HTMLButtonElement>(null);
  const submitting = useRef(false);
  const [saved, setSaved] = useState<RepairVisitResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [reloading, startReload] = useTransition();
  const [error, setError] = useState<{ text: string; reload?: boolean }>();
  const currentResponse =
    visit?.response === "change_requested"
      ? visit.response
      : (saved ?? visit?.response);
  const controlsVisible =
    Boolean(visit && canRespond) &&
    !error?.reload &&
    currentResponse !== "change_requested";

  useEffect(() => {
    if (saved) responseLabel.current?.focus();
  }, [saved]);

  useEffect(() => {
    if (error?.reload) reload.current?.focus();
  }, [error?.reload]);

  async function respond(response: RepairVisitResponse) {
    if (!visit || !controlsVisible || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError(undefined);
    try {
      const result = await respondToRepairVisit({
        requestId,
        leaseId,
        visitVersion: visit.version,
        response,
      });
      if (result.success) {
        setSaved(result.response);
        router.refresh();
      } else {
        setError({
          text: result.error,
          reload: result.reason !== "unavailable",
        });
      }
    } catch {
      setError({ text: retryText });
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <section
      className="mt-3 space-y-2 border-t border-gray-200 pt-3 text-sm"
      aria-labelledby={headingId}
      aria-busy={busy || reloading}
    >
      <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <h3 id={headingId} className="font-semibold text-gray-900">
          Repair visit
        </h3>
        <p className="break-words text-gray-700">
          <time dateTime={date}>{formatRentDate(date)}</time>
          {slot && ` · ${repairSlotLabel(slot)}`}
        </p>
      </div>
      {!slot && <p className="text-gray-600">Time to be arranged.</p>}
      {currentResponse && (
        <p
          ref={responseLabel}
          tabIndex={-1}
          role="status"
          className="font-semibold text-gray-900 focus:outline-none"
        >
          {currentResponse === "change_requested"
            ? "Another time requested"
            : slot
              ? "Visit confirmed"
              : "Date confirmed"}
        </p>
      )}
      {canRespond && currentResponse === "change_requested" && (
        <p className="text-gray-600">
          Your landlord has your request. This visit stays scheduled until they
          change it.
        </p>
      )}
      {controlsVisible && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {!currentResponse && (
              <button
                type="button"
                aria-describedby={instructionsId}
                className="action-primary min-h-11 rounded-lg px-3 text-sm font-semibold disabled:opacity-50"
                disabled={busy}
                onClick={() => void respond("confirmed")}
              >
                {slot ? "Confirm visit" : "Confirm date"}
              </button>
            )}
            <button
              type="button"
              className={secondaryButton}
              disabled={busy}
              onClick={() => void respond("change_requested")}
            >
              Request another time
            </button>
          </div>
          {!currentResponse && (
            <p id={instructionsId} className="text-gray-600">
              Entry permission is separate.
            </p>
          )}
        </>
      )}
      {busy && (
        <p role="status" className="text-gray-600">
          Saving response…
        </p>
      )}
      {error && (
        <div className="space-y-1">
          <p role="alert" className="text-red-700">
            {error.text}
          </p>
          {error.reload && (
            <button
              ref={reload}
              type="button"
              className={secondaryButton}
              disabled={reloading}
              onClick={() =>
                startReload(() => {
                  router.refresh();
                  setError(undefined);
                })
              }
            >
              {reloading ? "Reloading…" : "Reload visit"}
            </button>
          )}
        </div>
      )}
    </section>
  );
}
