"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui";
import {
  PROVIDER_LIFECYCLE_TRANSITIONS,
  QUOTABLE_BOOKING_STATUSES,
} from "@/lib/constants/booking";
import {
  cancelBookingAsProvider,
  completeJob,
  startJob,
} from "@/lib/services/booking-lifecycle";
import type { BookingStatus } from "@/types/bookings";
import {
  acceptBooking,
  confirmBookingAfterQuote,
  rejectBooking,
} from "./actions";
import styles from "./job-detail.module.css";

interface JobActionButtonsProps {
  bookingId: string;
  bookingStatus: BookingStatus;
  hasActiveQuote: boolean;
  acceptanceGate: JobAcceptanceGate | null;
  quotesUnavailable?: boolean;
  requiresAcceptedQuote?: boolean;
}

export type JobAcceptanceGate =
  | "required"
  | "under-review"
  | "rejected"
  | "unavailable";

type ReasonMode = "decline" | "cancel";

const actionLabels: Partial<Record<BookingStatus, string>> = {
  in_progress: "Start job",
  completed: "Mark complete",
};

const verificationActions = {
  required: {
    note: "Verify your account before accepting bookings.",
    label: "Verify account",
  },
  "under-review": {
    note: "Your verification is under review. You can accept bookings after approval.",
    label: "View verification status",
  },
  rejected: {
    note: "Review the feedback and resubmit your documents to accept bookings.",
    label: "Review and resubmit",
  },
} as const;

export function JobActionButtons({
  bookingId,
  bookingStatus,
  hasActiveQuote,
  acceptanceGate,
  quotesUnavailable = false,
  requiresAcceptedQuote = false,
}: JobActionButtonsProps) {
  const router = useRouter();
  const { success: showSuccess } = useToast();
  const [isPending, startTransition] = useTransition();
  const [reasonMode, setReasonMode] = useState<ReasonMode | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);

  const jobPath = `/dashboard/provider/jobs/${bookingId}`;
  const canAccept =
    !requiresAcceptedQuote &&
    (bookingStatus === "submitted" || bookingStatus === "provider_viewed");
  const canQuote = QUOTABLE_BOOKING_STATUSES.includes(bookingStatus);
  const canConfirm = bookingStatus === "quote_accepted";
  const gate = canAccept || canConfirm ? acceptanceGate : null;
  const verification =
    gate && gate !== "unavailable" ? verificationActions[gate] : null;
  const transitions = PROVIDER_LIFECYCLE_TRANSITIONS[bookingStatus] ?? [];
  const control = styles.control;
  const primary = `${control} action-primary`;
  const secondary = `${control} ${styles.secondary}`;
  const danger = `${control} ${styles.danger}`;

  useEffect(() => {
    if (reasonMode) reasonInput.current?.focus();
  }, [reasonMode]);

  function run(
    task: () => Promise<{ success: boolean; error?: string; code?: string }>,
    successMessage: string,
  ) {
    setError(null);
    startTransition(async () => {
      try {
        const result = await task();
        if (!result.success) {
          if (result.code === "verification-required") router.refresh();
          setError(
            result.error || "Couldn’t save the update. Please try again.",
          );
          return;
        }
        setReasonMode(null);
        setReason("");
        showSuccess(successMessage);
        router.refresh();
      } catch {
        setError("Couldn’t save the update. Please try again.");
      }
    });
  }

  function showReason(mode: ReasonMode, trigger: HTMLButtonElement) {
    returnFocus.current = trigger;
    setReasonMode(mode);
    setError(null);
  }

  if (!canQuote && !canConfirm && transitions.length === 0) return null;

  return (
    <>
      {(gate || (canQuote && quotesUnavailable)) && (
        <p id="job-acceptance-note" className={styles.acceptanceNote}>
          {quotesUnavailable
            ? "Quotes and booking acceptance are unavailable while your account is suspended."
            : (verification?.note ??
              "Booking acceptance is unavailable while your provider profile is inactive.")}
        </p>
      )}
      <div className={styles.actions}>
        {verification && (
          <Link
            href={`/dashboard/verify-provider?booking=${encodeURIComponent(bookingId)}`}
            className={primary}
            aria-describedby="job-acceptance-note"
          >
            {verification.label}
          </Link>
        )}
        {canConfirm && !gate && (
          <button
            type="button"
            className={primary}
            disabled={isPending}
            onClick={() =>
              run(
                () => confirmBookingAfterQuote(bookingId),
                "Booking confirmed",
              )
            }
          >
            {isPending ? "Confirming…" : "Confirm booking"}
          </button>
        )}
        {canQuote && !quotesUnavailable && (
          <Link
            href={jobPath + "/quote"}
            className={verification ? secondary : primary}
          >
            {hasActiveQuote
              ? "Revise quote"
              : requiresAcceptedQuote
                ? "Send a quote"
                : "Send quote"}
          </Link>
        )}
        {canAccept && !gate && (
          <button
            type="button"
            className={secondary}
            disabled={isPending || reasonMode !== null}
            onClick={() => run(() => acceptBooking(bookingId), "Job accepted")}
          >
            {isPending && !reasonMode ? "Accepting…" : "Accept job"}
          </button>
        )}
        {canQuote && (
          <button
            type="button"
            className={secondary}
            disabled={isPending}
            onClick={(event) => showReason("decline", event.currentTarget)}
          >
            Decline job
          </button>
        )}
        {transitions.map(({ toStatus, label }, index) => {
          const className = index === 0 ? primary : secondary;
          if (toStatus === "scheduled" || toStatus === "requires_followup") {
            return (
              <Link
                key={toStatus}
                href={jobPath + "/schedule"}
                className={className}
              >
                {bookingStatus === "confirmed" ? "Schedule visit" : label}
              </Link>
            );
          }
          if (toStatus === "cancelled_provider") {
            return (
              <button
                key={toStatus}
                type="button"
                className={danger}
                disabled={isPending}
                onClick={(event) => showReason("cancel", event.currentTarget)}
              >
                Cancel job
              </button>
            );
          }
          const task = toStatus === "in_progress" ? startJob : completeJob;
          return (
            <button
              key={toStatus}
              type="button"
              className={className}
              disabled={isPending || reasonMode !== null}
              onClick={() =>
                run(
                  () => task(bookingId),
                  toStatus === "in_progress"
                    ? "Job started"
                    : "Work marked complete",
                )
              }
            >
              {isPending && !reasonMode
                ? "Saving…"
                : (actionLabels[toStatus] ?? label)}
            </button>
          );
        })}
      </div>

      {reasonMode && (
        <form
          className={styles.reasonForm}
          onSubmit={(event) => {
            event.preventDefault();
            const message = reason.trim();
            if (!message) {
              setError("Enter a reason for the customer.");
              reasonInput.current?.focus();
              return;
            }
            const task =
              reasonMode === "cancel" ? cancelBookingAsProvider : rejectBooking;
            run(
              () => task(bookingId, message),
              reasonMode === "cancel" ? "Job cancelled" : "Job declined",
            );
          }}
        >
          <h3>
            {reasonMode === "cancel" ? "Cancel this job?" : "Decline this job?"}
          </h3>
          <label>
            Reason for the customer
            <textarea
              ref={reasonInput}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              disabled={isPending}
            />
          </label>
          <div className={styles.actions}>
            <button type="submit" className={danger} disabled={isPending}>
              {isPending
                ? "Saving…"
                : reasonMode === "cancel"
                  ? "Confirm cancellation"
                  : "Confirm decline"}
            </button>
            <button
              type="button"
              className={secondary}
              disabled={isPending}
              onClick={() => {
                setReasonMode(null);
                setReason("");
                setError(null);
                returnFocus.current?.focus();
              }}
            >
              Keep job
            </button>
          </div>
        </form>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </>
  );
}
