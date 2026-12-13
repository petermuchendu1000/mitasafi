"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui";
import {
  formatVisitDate,
  formatVisitTime,
  parseVisitTime,
} from "@/lib/booking-time";
import { scheduleJob } from "@/lib/services/booking-lifecycle";
import styles from "./schedule-visit.module.css";

interface ScheduleJobFormProps {
  bookingId: string;
  expectedUpdatedAt: string | null;
  today: string;
  timing?: { label: string; value: string };
  suggested?: { date: string; time: string };
}

function isFutureVisit(start: Date | null): start is Date {
  return start !== null && start.getTime() > Date.now();
}

export function ScheduleJobForm({
  bookingId,
  expectedUpdatedAt,
  today,
  timing,
  suggested,
}: ScheduleJobFormProps) {
  const router = useRouter();
  const { success: showSuccess } = useToast();
  const [isPending, startTransition] = useTransition();
  const [date, setDate] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [error, setError] = useState<{ text: string } | null>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const submitting = useRef(false);

  const startTime = parseVisitTime(date, start);
  const endTime = parseVisitTime(date, end);
  const showPreview = startTime && (!end || (endTime && endTime > startTime));

  useEffect(() => {
    if (error) errorMessage.current?.focus();
  }, [error]);

  function showError(text: string) {
    setError({ text });
  }

  function usePreferredTime() {
    if (!suggested) return;
    setDate(suggested.date);
    setStart(suggested.time);
    setError(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting.current) return;

    if (!isFutureVisit(startTime)) {
      showError("Choose a future date and start time.");
      return;
    }
    if (end && (!endTime || endTime <= startTime)) {
      showError("Choose an end time after the start on the same day.");
      return;
    }

    setError(null);
    submitting.current = true;
    startTransition(async () => {
      try {
        const result = await scheduleJob({
          bookingId,
          expectedUpdatedAt,
          scheduledStart: startTime.toISOString(),
          scheduledEnd: endTime?.toISOString(),
        });
        if (result.success) {
          showSuccess("Visit scheduled");
          router.replace(`/dashboard/provider/jobs/${bookingId}`);
          return;
        }
        showError(
          result.error || "Couldn’t schedule the visit. Please try again.",
        );
      } catch {
        showError("Couldn’t schedule the visit. Please try again.");
      }
      submitting.current = false;
    });
  }

  return (
    <form
      className={styles.form}
      onSubmit={handleSubmit}
      aria-labelledby="visit-time-heading"
    >
      {timing && (
        <div className={styles.preference}>
          <div>
            <p className={styles.label}>{timing.label}</p>
            <p className={styles.preferenceTime}>{timing.value}</p>
          </div>
          {suggested && (
            <button
              type="button"
              className={styles.secondary}
              onClick={usePreferredTime}
              disabled={isPending}
            >
              Use preferred time
            </button>
          )}
        </div>
      )}

      <fieldset className={styles.fields} disabled={isPending}>
        <legend id="visit-time-heading">Visit time</legend>
        <p className={styles.timeZone}>East Africa Time (EAT)</p>
        <div className={styles.inputGrid}>
          <label className={styles.field}>
            <span>Date</span>
            <input
              type="date"
              value={date}
              onChange={(event) => {
                setDate(event.target.value);
                setError(null);
              }}
              min={today}
              required
            />
          </label>
          <label className={styles.field}>
            <span>Start time</span>
            <input
              type="time"
              value={start}
              onChange={(event) => {
                setStart(event.target.value);
                setError(null);
              }}
              required
            />
          </label>
          <label className={styles.field}>
            <span>
              End time <span className={styles.optional}>(optional)</span>
            </span>
            <input
              type="time"
              value={end}
              onChange={(event) => {
                setEnd(event.target.value);
                setError(null);
              }}
            />
          </label>
        </div>
      </fieldset>

      <div className={styles.result}>
        <div aria-live="polite">
          {showPreview && (
            <div className={styles.preview}>
              <p className={styles.label}>Visit preview</p>
              <p>
                <time dateTime={startTime.toISOString()}>
                  {formatVisitDate(startTime)}, {formatVisitTime(startTime)}
                </time>
                {endTime && (
                  <>
                    {" "}
                    to{" "}
                    <time dateTime={endTime.toISOString()}>
                      {formatVisitTime(endTime)}
                    </time>
                  </>
                )}{" "}
                EAT
              </p>
            </div>
          )}
        </div>
        {error && (
          <p
            className={styles.error}
            ref={errorMessage}
            role="alert"
            tabIndex={-1}
          >
            {error.text}
          </p>
        )}
        <button
          type="submit"
          className={`action-primary ${styles.submit}`}
          disabled={isPending}
        >
          {isPending ? "Scheduling…" : "Confirm visit time"}
        </button>
        <p className={styles.handoff}>
          The customer will see this time in their booking.
        </p>
      </div>
    </form>
  );
}
