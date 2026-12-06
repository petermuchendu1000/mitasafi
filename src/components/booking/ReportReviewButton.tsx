"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { Check, Flag } from "lucide-react";
import { flagReview } from "@/lib/services/reviews";

interface ReportReviewButtonProps {
  reviewId: string;
  isAuthenticated: boolean;
}

const triggerClass =
  "inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm text-[var(--muted)] hover:text-[var(--brand-link)] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)]";

export function ReportReviewButton({
  reviewId,
  isAuthenticated,
}: ReportReviewButtonProps) {
  const pathname = usePathname();
  const fieldId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [isPending, startTransition] = useTransition();
  const [showForm, setShowForm] = useState(false);
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (showForm) input.current?.focus();
  }, [showForm]);

  if (message) {
    return (
      <p
        role="status"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm text-[var(--brand-link)]"
      >
        <Check size={14} aria-hidden="true" /> {message}
      </p>
    );
  }

  if (!isAuthenticated) {
    const returnPath = pathname || "/services/browse";
    return (
      <Link
        href={`/login?redirectTo=${encodeURIComponent(returnPath)}`}
        className={triggerClass}
      >
        <Flag size={14} aria-hidden="true" /> Sign in to report
      </Link>
    );
  }

  if (!showForm) {
    return (
      <button
        type="button"
        ref={trigger}
        className={triggerClass}
        onClick={() => setShowForm(true)}
      >
        <Flag size={14} aria-hidden="true" /> Report
      </button>
    );
  }

  return (
    <form
      action={() => {
        if (!reason.trim() || isPending) return;
        setError(null);

        startTransition(async () => {
          try {
            const result = await flagReview(reviewId, reason);
            if (result.success) {
              setMessage(
                result.alreadyReported ? "Report already received" : "Reported",
              );
            } else {
              setError(result.error ?? "Couldn’t send your report. Try again.");
            }
          } catch {
            setError("Couldn’t send your report. Try again.");
          }
        });
      }}
      className="grid w-full min-w-0 gap-2 rounded-lg border border-[var(--line)] p-3"
      aria-busy={isPending}
    >
      <label
        htmlFor={fieldId}
        className="text-sm font-semibold text-[var(--ink)]"
      >
        Why are you reporting this review?
      </label>
      <textarea
        id={fieldId}
        ref={input}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        rows={3}
        maxLength={500}
        required
        readOnly={isPending}
        aria-describedby={error ? `${fieldId}-error` : undefined}
        className="w-full resize-y rounded-md border border-[var(--control-line)] bg-[var(--paper)] p-2.5 text-base text-[var(--ink)] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)]"
      />
      {error && (
        <p
          id={`${fieldId}-error`}
          role="alert"
          className="text-sm text-red-700"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2">
        <button
          type="button"
          disabled={isPending}
          className={triggerClass}
          onClick={() => {
            setShowForm(false);
            setReason("");
            setError(null);
            requestAnimationFrame(() => trigger.current?.focus());
          }}
        >
          Cancel
        </button>
        <button
          type="submit"
          disabled={isPending || !reason.trim()}
          className="min-h-11 rounded-md bg-[var(--brand-link)] hover:bg-[var(--brand-strong)] px-3 text-sm font-semibold text-[var(--paper)] focus-visible:outline-2 focus-visible:outline-[var(--brand-focus)] focus-visible:outline-offset-2 disabled:opacity-60"
        >
          {isPending ? "Sending…" : "Submit report"}
        </button>
      </div>
    </form>
  );
}
