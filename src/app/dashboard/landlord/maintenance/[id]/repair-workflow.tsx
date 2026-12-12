"use client";

import { CalendarDays } from "lucide-react";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { formatShortDate } from "@/components/dashboard/landlord/MaintenanceRequestCard";
import {
  landlordRepairHref,
  repairScheduleSlots,
  repairSlotLabel,
  repairToday,
  repairWorkflowActions,
  type RepairScheduleSlot,
  type RepairWorkflowOperation,
} from "@/lib/landlord/repair-workflow";
import type { RepairCompletionResponse } from "@/lib/repairs/completion";
import type { RepairVisitResponse } from "@/lib/repairs/visit";
import { updateLandlordRepair } from "../actions";

const controls =
  "inline-flex min-h-11 max-w-full items-center justify-center gap-2 rounded-lg px-3.5 py-2 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:cursor-not-allowed disabled:opacity-60";
const secondary = `${controls} border border-gray-300 bg-white text-gray-800 hover:bg-gray-50`;
const primary = `${controls} action-primary`;
const danger = `${secondary} text-red-700 hover:bg-red-50`;
const input =
  "min-h-11 w-full min-w-0 max-w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-700";

const statusActions = [
  { operation: "acknowledge", label: "Acknowledge" },
  { operation: "start", label: "Start repair" },
  { operation: "complete", label: "Mark complete" },
  { operation: "close", label: "Close request" },
  { operation: "reopen", label: "Reopen request" },
  { operation: "cancel", label: "Cancel request" },
] as const;

const confirmations = {
  complete: {
    question: "Mark this repair complete?",
    detail: "Use this once the work is finished.",
    label: "Confirm completion",
  },
  close: {
    question: "Close this request?",
    detail: "The completed request stays in your maintenance history.",
    label: "Confirm closure",
  },
  reopen: {
    question: "Reopen this request?",
    detail:
      "It returns to your active repairs. You can schedule a fresh visit.",
    label: "Confirm reopening",
  },
  cancel: {
    question: "Cancel this request?",
    detail:
      "This clears the visit date and moves the request to your maintenance history.",
    label: "Confirm cancellation",
  },
  clear_schedule: {
    question: "Clear the visit date?",
    detail: "You can schedule another visit from this request.",
    label: "Clear visit date",
  },
} as const;

type ConfirmedOperation = keyof typeof confirmations;
type Panel = { operation: "schedule" | ConfirmedOperation; revision: string };
type Feedback =
  | { kind: "saved"; text: string; awaitingRevision?: string }
  | { kind: "error"; text: string; staleRevision?: string };

function isConfirmed(
  operation: RepairWorkflowOperation,
): operation is ConfirmedOperation {
  return Object.prototype.hasOwnProperty.call(confirmations, operation);
}

function scheduleSlot(value: string | null): RepairScheduleSlot | null {
  return value === "morning" || value === "afternoon" ? value : null;
}

export function RepairWorkflow({
  requestId,
  status,
  updatedAt,
  scheduledDate,
  scheduledTimeSlot,
  visitResponse,
  awaitingRenterReply,
  completionResponse,
  completionReplyDate,
  awaitingCompletionReply,
  earliestVisit,
  hasTenant,
}: {
  requestId: string;
  status: string | null;
  updatedAt: string | null;
  scheduledDate: string | null;
  scheduledTimeSlot: string | null;
  visitResponse: RepairVisitResponse | null;
  awaitingRenterReply: boolean;
  completionResponse: RepairCompletionResponse | null;
  completionReplyDate: { value: string; label: string } | null;
  awaitingCompletionReply: boolean;
  earliestVisit: string;
  hasTenant: boolean;
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [pending, startTransition] = useTransition();
  const revision = JSON.stringify([
    status,
    updatedAt,
    scheduledDate,
    scheduledTimeSlot,
  ]);
  const operations = repairWorkflowActions(status);
  const showVisitResponse =
    Boolean(scheduledDate) && operations.includes("schedule");
  const needsNewVisit =
    showVisitResponse && visitResponse === "change_requested";
  const showCompletionOutcome = Boolean(
    completionResponse || awaitingCompletionReply,
  );
  const currentPanel = panel?.revision === revision ? panel.operation : null;
  const confirmation =
    currentPanel && isConfirmed(currentPanel)
      ? confirmations[currentPanel]
      : null;
  const waitingForRefresh =
    (feedback?.kind === "saved" && feedback.awaitingRevision === revision) ||
    (feedback?.kind === "error" && feedback.staleRevision === revision);
  const message =
    feedback?.kind === "error" && feedback.staleRevision && !waitingForRefresh
      ? null
      : feedback;
  const busy = pending || waitingForRefresh;
  const recognizedSlot = scheduleSlot(scheduledTimeSlot);
  const shownSlot = repairSlotLabel(scheduledTimeSlot);
  const workflow = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<Panel["operation"] | null>(null);
  const panelFocus = useRef<HTMLHeadingElement>(null);
  const saveDate = useRef<HTMLInputElement>(null);
  const feedbackRef = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (currentPanel === "schedule") saveDate.current?.focus();
    else if (currentPanel) panelFocus.current?.focus();
    else if (returnFocus.current) {
      workflow.current
        ?.querySelector<HTMLButtonElement>(
          `button[data-repair-operation="${returnFocus.current}"]`,
        )
        ?.focus();
      returnFocus.current = null;
    }
  }, [currentPanel]);

  useEffect(() => {
    if (message) feedbackRef.current?.focus();
  }, [message]);

  function dismiss() {
    returnFocus.current = currentPanel;
    setPanel(null);
  }

  function openPanel(operation: Panel["operation"]) {
    if (busy) return;
    setFeedback(null);
    setPanel({ operation, revision });
  }

  function save(
    operation: RepairWorkflowOperation,
    scheduled?: {
      scheduledDate: string;
      scheduledTimeSlot: RepairScheduleSlot | null;
    },
  ) {
    if (busy || !operations.includes(operation)) return;
    setFeedback(null);
    startTransition(async () => {
      try {
        const result = await updateLandlordRepair({
          requestId,
          displayedStatus: status,
          displayedUpdatedAt: updatedAt,
          operation,
          ...scheduled,
        });
        if (!result.ok) {
          setFeedback({
            kind: "error",
            text: result.error,
            staleRevision: result.reload ? revision : undefined,
          });
          if (result.reload) setPanel(null);
          return;
        }
        setPanel(null);
        setFeedback({
          kind: "saved",
          text: result.changed
            ? operation === "schedule"
              ? "Visit saved."
              : operation === "clear_schedule"
                ? "Visit cleared."
                : "Request updated."
            : "This request is already up to date.",
          awaitingRevision: result.changed ? revision : undefined,
        });
        router.refresh();
      } catch {
        setPanel(null);
        setFeedback({
          kind: "error",
          text: "We couldn’t confirm the update. Refresh this request before trying again.",
          staleRevision: revision,
        });
      }
    });
  }

  function saveSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const date = data.get("date");
    if (typeof date !== "string" || date < repairToday()) {
      setFeedback({
        kind: "error",
        text: "Choose today or a future date in Nairobi.",
      });
      return;
    }
    save("schedule", {
      scheduledDate: date,
      scheduledTimeSlot: scheduleSlot(String(data.get("timeSlot") ?? "")),
    });
  }

  const currentStatusActions = statusActions.filter(({ operation }) =>
    operations.includes(operation),
  );
  const confirmationPanel =
    confirmation && currentPanel ? (
      <div className="space-y-3 border-t border-gray-200 pt-4">
        <div className="space-y-1">
          <h3
            ref={panelFocus}
            tabIndex={-1}
            className="text-sm font-semibold text-gray-950"
          >
            {confirmation.question}
          </h3>
          <p className="text-sm leading-6 text-gray-700">
            {confirmation.detail}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={secondary}
            disabled={pending}
            onClick={dismiss}
          >
            Back
          </button>
          <button
            type="button"
            disabled={busy}
            className={currentPanel === "cancel" ? danger : primary}
            onClick={() => save(currentPanel)}
          >
            {confirmation.label}
          </button>
        </div>
      </div>
    ) : null;
  return (
    <div ref={workflow} className="space-y-5 sm:space-y-6">
      <section
        id="repair-visit"
        className="min-w-0 scroll-mt-24 space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-6"
        aria-labelledby="repair-visit-title"
      >
        <div className="flex min-w-0 items-start gap-3">
          <CalendarDays
            size={19}
            className="mt-0.5 shrink-0 text-brand-700"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h2
              id="repair-visit-title"
              className="text-base font-semibold text-gray-950"
            >
              Repair visit
            </h2>
            <p className="mt-1 text-sm leading-6 text-gray-700 [overflow-wrap:anywhere]">
              {scheduledDate ? (
                <>
                  <time dateTime={scheduledDate}>
                    {formatShortDate(scheduledDate)}
                  </time>
                  {shownSlot ? ` · ${shownSlot}` : " · Time to be arranged"}
                </>
              ) : (
                "No date scheduled"
              )}
            </p>
            {showVisitResponse && (visitResponse || awaitingRenterReply) && (
              <div className="mt-2 space-y-1 text-sm">
                {needsNewVisit ? (
                  <>
                    <p className="font-semibold text-gray-950">
                      Renter asked for another time
                    </p>
                    <p className="text-gray-600">
                      The current visit stays scheduled until you change it.
                    </p>
                  </>
                ) : visitResponse === "confirmed" ? (
                  <p className="font-medium text-brand-700">
                    {shownSlot
                      ? "Renter confirmed the visit"
                      : "Renter confirmed the date"}
                  </p>
                ) : awaitingRenterReply ? (
                  <p className="text-gray-600">
                    Awaiting the renter’s response
                  </p>
                ) : null}
              </div>
            )}
          </div>
        </div>
        {currentPanel === "schedule" ? (
          <form
            onSubmit={saveSchedule}
            className="space-y-4 border-t border-gray-200 pt-4"
          >
            <div className="grid min-w-0 gap-4 sm:grid-cols-2">
              <label className="block min-w-0 space-y-1.5 text-sm font-medium text-gray-900">
                <span>Visit date</span>
                <input
                  ref={saveDate}
                  name="date"
                  type="date"
                  required
                  min={earliestVisit}
                  defaultValue={
                    scheduledDate && scheduledDate >= earliestVisit
                      ? scheduledDate
                      : undefined
                  }
                  disabled={busy}
                  className={input}
                />
              </label>
              <label className="block min-w-0 space-y-1.5 text-sm font-medium text-gray-900">
                <span>
                  Time slot{" "}
                  <span className="font-normal text-gray-600">(optional)</span>
                </span>
                <select
                  name="timeSlot"
                  defaultValue={recognizedSlot ?? ""}
                  disabled={busy}
                  className={input}
                >
                  <option value="">No time slot</option>
                  {Object.entries(repairScheduleSlots).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {hasTenant && (
              <p className="text-sm leading-6 text-gray-600">
                A linked tenant can see the saved date in My Home.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={primary} disabled={busy}>
                Save visit
              </button>
              <button
                type="button"
                className={secondary}
                disabled={pending}
                onClick={dismiss}
              >
                Back
              </button>
            </div>
          </form>
        ) : currentPanel === "clear_schedule" ? (
          confirmationPanel
        ) : (
          operations.includes("schedule") && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                className={needsNewVisit ? primary : secondary}
                disabled={busy}
                data-repair-operation="schedule"
                onClick={() => openPanel("schedule")}
              >
                {scheduledDate ? "Reschedule visit" : "Schedule visit"}
              </button>
              {scheduledDate && operations.includes("clear_schedule") && (
                <button
                  type="button"
                  className={secondary}
                  disabled={busy}
                  data-repair-operation="clear_schedule"
                  onClick={() => openPanel("clear_schedule")}
                >
                  Clear visit
                </button>
              )}
            </div>
          )
        )}
      </section>
      <section
        id={showCompletionOutcome ? undefined : "repair-outcome"}
        tabIndex={showCompletionOutcome ? undefined : -1}
        className="min-w-0 scroll-mt-24 space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-6"
        aria-labelledby="repair-progress-title"
      >
        <h2
          id="repair-progress-title"
          className="text-base font-semibold text-gray-950"
        >
          Update status
        </h2>
        {showCompletionOutcome && (
          <section
            id="repair-outcome"
            tabIndex={-1}
            aria-labelledby="repair-outcome-title"
            className="min-w-0 scroll-mt-24 space-y-1 border-b border-gray-200 pb-4 text-sm"
          >
            <h3
              id="repair-outcome-title"
              className="font-semibold text-gray-950"
            >
              Renter’s response
            </h3>
            {completionResponse === "needs_attention" ? (
              <>
                <p className="font-semibold text-amber-900">
                  Renter reported the repair still needs attention
                </p>
                {operations.includes("schedule") && (
                  <p className="text-gray-600">
                    Arrange a follow-up visit or continue work from this
                    request.
                  </p>
                )}
              </>
            ) : completionResponse === "fixed" ? (
              <p className="font-medium text-brand-700">
                Renter confirmed the repair is fixed
              </p>
            ) : (
              <p className="text-gray-600">Awaiting the renter’s response</p>
            )}
            {completionResponse && completionReplyDate && (
              <p className="text-gray-600">
                Recorded{" "}
                <time dateTime={completionReplyDate.value}>
                  {completionReplyDate.label}
                </time>
              </p>
            )}
          </section>
        )}
        {confirmationPanel && currentPanel !== "clear_schedule" ? (
          confirmationPanel
        ) : currentStatusActions.length ? (
          <div className="flex flex-wrap gap-2">
            {currentStatusActions.map(({ operation, label }, index) => (
              <button
                key={operation}
                type="button"
                disabled={busy || currentPanel !== null}
                data-repair-operation={operation}
                className={
                  operation === "cancel"
                    ? danger
                    : index === 0
                      ? primary
                      : secondary
                }
                onClick={() =>
                  isConfirmed(operation)
                    ? openPanel(operation)
                    : save(operation)
                }
              >
                {label}
              </button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-gray-700">
            This request has no status actions.
          </p>
        )}
        {pending && (
          <p role="status" className="text-sm text-gray-700">
            Updating request…
          </p>
        )}
        {message && (
          <p
            ref={feedbackRef}
            tabIndex={-1}
            role={message.kind === "error" ? "alert" : "status"}
            className={`text-sm leading-6 ${message.kind === "error" ? "text-red-700" : "text-brand-700"}`}
          >
            {message.text}
          </p>
        )}
        {waitingForRefresh && !pending && (
          <a className={secondary} href={landlordRepairHref(requestId)}>
            Refresh request
          </a>
        )}
      </section>
    </div>
  );
}
