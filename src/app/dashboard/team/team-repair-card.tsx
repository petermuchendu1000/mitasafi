"use client";

import { CalendarDays } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { RepairPhotos } from "@/components/dashboard/repair-photos";
import {
  labelFor,
  maintenanceCategoryLabels,
  maintenanceStatusLabels,
  maintenanceUrgencyLabels,
} from "@/lib/landlord/labels";
import {
  repairSlotLabel,
  repairWorkflowActions,
} from "@/lib/landlord/repair-workflow";
import { teamRepairTargets } from "@/lib/landlord/team-repair-status";
import type { TeamRepair } from "@/lib/landlord/team-workspace";
import { updateTeamRepairStatus } from "./actions";

const date = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "Africa/Nairobi",
});

const repairButton =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-300 px-4 py-2 text-left text-sm font-semibold text-gray-900 hover:border-brand-600 hover:text-brand-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60";

function RepairDate({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;
  const timestamp = new Date(value);
  if (Number.isNaN(timestamp.getTime())) return null;
  return (
    <div className="flex flex-wrap gap-x-1.5">
      <dt className="font-medium text-gray-800">{label}</dt>
      <dd>
        <time dateTime={value}>{date.format(timestamp)}</time>
      </dd>
    </div>
  );
}

export function RefreshTeamWorkspace({
  label = "Try again",
}: {
  label?: string;
}) {
  return (
    <button
      type="button"
      onClick={() => window.location.reload()}
      className={repairButton}
    >
      {label}
    </button>
  );
}

type Result = Awaited<ReturnType<typeof updateTeamRepairStatus>>;

export function TeamRepairCard({
  assignmentId,
  repair,
  canEdit,
}: {
  assignmentId: string;
  repair: TeamRepair;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{
    outcome: Result;
    fromStatus: TeamRepair["status"];
    fromUpdatedAt: TeamRepair["updatedAt"];
  } | null>(null);
  const titleId = useId();
  const confirmationId = useId();
  const finishButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const feedbackText = useRef<HTMLParagraphElement>(null);
  const returnFocus = useRef(false);

  const sameSnapshot =
    feedback?.fromStatus === repair.status &&
    feedback?.fromUpdatedAt === repair.updatedAt;
  const result = feedback?.outcome;
  const waitingForRefresh = result?.ok && sameSnapshot;
  const status = waitingForRefresh ? result.status : repair.status;
  const transitions = canEdit ? teamRepairTargets(status) : [];
  const needsReload = result?.ok === false && result.reload && sameSnapshot;
  const blocked = pending || waitingForRefresh;
  const saved =
    result?.ok && (waitingForRefresh || repair.status === result.status);
  const visit = repair.visit;
  const visitDate = visit ? new Date(visit.date) : null;
  const activeVisit = repairWorkflowActions(status).includes("schedule");
  const visitResponse = activeVisit ? visit?.response : null;

  useEffect(() => {
    if (confirming) cancelButton.current?.focus();
    else if (returnFocus.current) {
      finishButton.current?.focus();
      returnFocus.current = false;
    }
  }, [confirming]);

  useEffect(() => {
    if (feedback) feedbackText.current?.focus({ preventScroll: true });
  }, [feedback]);

  function save(target: "in_progress" | "completed") {
    setFeedback(null);
    const snapshot = {
      fromStatus: repair.status,
      fromUpdatedAt: repair.updatedAt,
    };
    startTransition(async () => {
      let outcome: Result;
      try {
        outcome = await updateTeamRepairStatus(
          assignmentId,
          repair.id,
          repair.status,
          repair.updatedAt,
          target,
        );
      } catch {
        outcome = {
          ok: false,
          error:
            "We couldn’t confirm the update. Reload to check the request before trying again.",
          reload: true,
        };
      }
      setFeedback({ ...snapshot, outcome });
      if (outcome.ok) {
        setConfirming(false);
        router.refresh();
      }
    });
  }

  return (
    <li
      aria-labelledby={titleId}
      className="min-w-0 space-y-3 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5">
        <h3
          id={titleId}
          className="min-w-0 font-semibold text-gray-950 [overflow-wrap:anywhere]"
        >
          {repair.title}
        </h3>
        <p className="rounded-md border border-gray-200 px-2.5 py-1 text-sm font-medium text-gray-800">
          {labelFor(maintenanceStatusLabels, status ?? "open")}
        </p>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-gray-700 [overflow-wrap:anywhere]">
        <p>
          {repair.buildingName ??
            (repair.buildingId
              ? "Property unavailable"
              : "Standalone unit")}{" "}
          · Unit {repair.unitNumber}
        </p>
        <p>{labelFor(maintenanceCategoryLabels, repair.category)}</p>
        {(repair.urgency === "emergency" || repair.urgency === "high") && (
          <p className="font-semibold text-red-800">
            {labelFor(maintenanceUrgencyLabels, repair.urgency)} priority
          </p>
        )}
      </div>
      {repair.description && (
        <p className="whitespace-pre-wrap text-sm leading-relaxed text-gray-700 [overflow-wrap:anywhere]">
          {repair.description}
        </p>
      )}
      <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600">
        <RepairDate label="Reported" value={repair.reportedAt} />
        {status !== "completed" &&
          status !== "closed" &&
          status !== "cancelled" && (
            <RepairDate label="Due" value={repair.dueDate} />
          )}
        <RepairDate label="Completed" value={repair.completedAt} />
      </dl>
      {visit && visitDate && !Number.isNaN(visitDate.valueOf()) && (
        <div className="flex min-w-0 items-start gap-2 border-t border-gray-200 pt-3">
          <CalendarDays
            className="mt-0.5 size-4 shrink-0 text-brand-700"
            aria-hidden="true"
          />
          <div className="min-w-0 space-y-1 text-sm text-gray-700">
            <p className="font-semibold text-gray-950">Repair visit</p>
            <p>
              <time dateTime={visit.date}>{date.format(visitDate)}</time>
              {visit.timeSlot
                ? ` · ${repairSlotLabel(visit.timeSlot)}`
                : " · Time to be arranged"}
            </p>
            {visitResponse === "change_requested" && (
              <p className="font-medium text-gray-950">
                Renter asked for another time
              </p>
            )}
            {visitResponse === "confirmed" && (
              <p className="font-medium text-brand-700">
                {visit.timeSlot
                  ? "Renter confirmed the visit"
                  : "Renter confirmed the date"}
              </p>
            )}
          </div>
        </div>
      )}
      <RepairPhotos requestId={repair.id} allowChanges={false} />
      {canEdit &&
        !needsReload &&
        transitions.length > 0 &&
        (confirming ? (
          <div
            role="group"
            aria-describedby={confirmationId}
            className="space-y-3 border-t border-gray-100 pt-3"
          >
            <p id={confirmationId} className="text-sm text-gray-700">
              Confirm that the repair is complete.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                ref={cancelButton}
                className={repairButton}
                type="button"
                disabled={blocked}
                onClick={() => {
                  returnFocus.current = true;
                  setConfirming(false);
                }}
              >
                Cancel
              </button>
              <button
                className={repairButton}
                type="button"
                disabled={blocked}
                onClick={() => save("completed")}
              >
                {pending ? "Saving…" : "Confirm completion"}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-3">
            {transitions.includes("in_progress") && (
              <button
                className={repairButton}
                type="button"
                disabled={blocked}
                onClick={() => save("in_progress")}
              >
                {pending ? "Saving…" : "Start repair"}
              </button>
            )}
            {transitions.includes("completed") && (
              <button
                ref={finishButton}
                className={repairButton}
                type="button"
                disabled={blocked}
                onClick={() => setConfirming(true)}
              >
                Mark complete
              </button>
            )}
          </div>
        ))}
      {saved && (
        <p
          ref={feedbackText}
          tabIndex={-1}
          role="status"
          className="text-sm font-medium text-gray-800"
        >
          {result.status === "completed"
            ? "Repair marked complete."
            : "Repair marked in progress."}
        </p>
      )}
      {waitingForRefresh && !pending && (
        <RefreshTeamWorkspace label="Reload repairs" />
      )}
      {result?.ok === false && sameSnapshot && (
        <div className="space-y-2">
          <p
            ref={feedbackText}
            tabIndex={-1}
            role="alert"
            className="text-sm text-red-800"
          >
            {result.error}
          </p>
          {needsReload && <RefreshTeamWorkspace label="Reload repairs" />}
        </div>
      )}
    </li>
  );
}
