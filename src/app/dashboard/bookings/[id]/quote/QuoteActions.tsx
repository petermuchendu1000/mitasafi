"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { acceptQuote, rejectQuote } from "./actions";
import styles from "./quote-review.module.css";

interface QuoteActionsProps {
  bookingId: string;
  quoteId: string;
  total: string;
  acceptBlocked?: boolean;
  quoteExpired?: boolean;
}

export function QuoteActions({
  bookingId,
  quoteId,
  total,
  acceptBlocked = false,
  quoteExpired = false,
}: QuoteActionsProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [decision, setDecision] = useState<"accept" | "decline" | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const declineButton = useRef<HTMLButtonElement>(null);
  const previousDecision = useRef<typeof decision>(null);
  const canAccept = !acceptBlocked && !quoteExpired;

  useEffect(() => {
    if (decision) {
      heading.current?.focus();
    } else if (previousDecision.current) {
      (previousDecision.current === "accept"
        ? acceptButton
        : declineButton
      ).current?.focus();
    }
    previousDecision.current = decision;
  }, [decision]);

  function saveResponse() {
    if (
      !decision ||
      submitted ||
      isPending ||
      (decision === "accept" && !canAccept)
    )
      return;

    setError(null);
    startTransition(async () => {
      try {
        const result =
          decision === "accept"
            ? await acceptQuote(bookingId, quoteId)
            : await rejectQuote(bookingId, quoteId, reason.trim());
        if (!result.success) {
          setError(
            result.error || "Couldn’t save your response. Please try again.",
          );
          return;
        }
        setSubmitted(true);
        router.refresh();
      } catch {
        setError("Couldn’t save your response. Please try again.");
      }
    });
  }

  return (
    <section className={styles.response} aria-labelledby="quote-response">
      {decision && (decision !== "accept" || canAccept) ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            saveResponse();
          }}
        >
          <h2 id="quote-response" ref={heading} tabIndex={-1}>
            {decision === "accept"
              ? "Accept this quote?"
              : "Decline this quote?"}
          </h2>
          <p>
            {decision === "accept"
              ? `You’ll agree to the quoted price of ${total}. The provider still needs to confirm the booking.`
              : "You can share a reason to help the provider revise their quote."}
          </p>
          {decision === "decline" && (
            <label className={styles.field}>
              Reason (optional)
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={3}
                disabled={isPending || submitted}
              />
            </label>
          )}
          <div className={styles.actions}>
            <button
              type="submit"
              className={
                decision === "accept"
                  ? `action-primary ${styles.button}`
                  : styles.dangerButton
              }
              disabled={isPending || submitted}
            >
              {submitted
                ? "Response saved"
                : isPending
                  ? "Saving…"
                  : decision === "accept"
                    ? "Confirm acceptance"
                    : "Confirm decline"}
            </button>
            <button
              type="button"
              className={styles.secondaryButton}
              disabled={isPending || submitted}
              onClick={() => {
                setDecision(null);
                setReason("");
                setError(null);
              }}
            >
              Go back
            </button>
          </div>
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </form>
      ) : (
        <>
          <h2 id="quote-response">Your response</h2>
          <p>
            {quoteExpired
              ? "This quote has expired. You can still decline it or message the provider."
              : acceptBlocked
                ? "This provider is currently unavailable. You can still decline the quote or message the provider."
                : "After you accept, the provider still needs to confirm the booking."}
          </p>
          <div className={styles.actions}>
            {canAccept && (
              <button
                type="button"
                ref={acceptButton}
                className={`action-primary ${styles.button}`}
                onClick={() => setDecision("accept")}
              >
                Accept quote
              </button>
            )}
            <button
              type="button"
              ref={declineButton}
              className={styles.secondaryButton}
              onClick={() => setDecision("decline")}
            >
              Decline quote
            </button>
          </div>
          <Link
            href={`/dashboard/bookings/${bookingId}#booking-messages`}
            className={styles.question}
          >
            Ask the provider a question
          </Link>
        </>
      )}
    </section>
  );
}
