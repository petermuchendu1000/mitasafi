"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { acceptQuote, rejectQuote } from "./actions";
import styles from "./quote-review.module.css";

interface QuoteActionsProps {
  bookingId: string;
  quoteId: string;
  offerVersion: string;
  quoteRevision: number;
  total: string;
  acceptBlocked?: boolean;
  quoteExpired?: boolean;
  declineNeedsCompletion?: boolean;
}

export function QuoteActions({
  bookingId,
  quoteId,
  offerVersion,
  quoteRevision,
  total,
  acceptBlocked = false,
  quoteExpired = false,
  declineNeedsCompletion = false,
}: QuoteActionsProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [decision, setDecision] = useState<"accept" | "decline" | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [quoteChanged, setQuoteChanged] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const acceptButton = useRef<HTMLButtonElement>(null);
  const declineButton = useRef<HTMLButtonElement>(null);
  const responseButton = useRef<HTMLButtonElement>(null);
  const previousDecision = useRef<typeof decision>(null);
  const canAccept = !acceptBlocked && !quoteExpired;
  const responseDecision = declineNeedsCompletion ? "decline" : decision;
  const isAccepting = responseDecision === "accept";
  const confirmationLabel = declineNeedsCompletion
    ? "Finish decline"
    : isAccepting
      ? "Confirm acceptance"
      : "Confirm decline";
  let responseLabel = confirmationLabel;
  if (isPending) {
    responseLabel = quoteChanged ? "Reloading…" : "Saving…";
  } else if (quoteChanged) {
    responseLabel = "Reload quote";
  } else if (submitted) {
    responseLabel = isAccepting ? "Quote accepted" : "Quote declined";
  }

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

  useEffect(() => {
    if (quoteChanged && !isPending) responseButton.current?.focus();
  }, [isPending, quoteChanged]);

  function reloadQuote() {
    startTransition(() => router.refresh());
  }

  function saveResponse() {
    if (
      !responseDecision ||
      submitted ||
      isPending ||
      quoteChanged ||
      (isAccepting && !canAccept)
    )
      return;

    setError(null);
    startTransition(async () => {
      try {
        const result = isAccepting
          ? await acceptQuote(bookingId, quoteId, offerVersion)
          : await rejectQuote(
              bookingId,
              quoteId,
              quoteRevision,
              declineNeedsCompletion ? undefined : reason.trim(),
            );
        if (!result.success) {
          setError(
            result.error || "Couldn’t save your response. Please try again.",
          );
          setQuoteChanged(result.quoteChanged === true);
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
      <div className="sr-only" role="status">
        {isPending || submitted ? responseLabel : ""}
      </div>
      {responseDecision && (!isAccepting || canAccept) ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            saveResponse();
          }}
        >
          <h2 id="quote-response" ref={heading} tabIndex={-1}>
            {quoteChanged
              ? "Quote changed"
              : declineNeedsCompletion
                ? "Finish declining this quote"
                : isAccepting
                  ? "Accept this quote?"
                  : "Decline this quote?"}
          </h2>
          {!quoteChanged && (
            <>
              <p id="quote-response-details">
                {declineNeedsCompletion ? (
                  "Any reason you shared is already saved. Finish the decline so the provider can send a revised quote."
                ) : isAccepting ? (
                  <>
                    You’re agreeing to pay <strong>{total}</strong> for this
                    service. Your booking stays pending until the provider
                    confirms it.
                  </>
                ) : (
                  "The provider can read any reason you share and use it to revise their quote."
                )}
              </p>
              {responseDecision === "decline" && !declineNeedsCompletion && (
                <label className={styles.field}>
                  Reason (optional)
                  <textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    rows={3}
                    aria-describedby="quote-response-details"
                    disabled={isPending || submitted}
                  />
                </label>
              )}
            </>
          )}
          <div className={styles.actions}>
            <button
              type={quoteChanged ? "button" : "submit"}
              ref={responseButton}
              onClick={quoteChanged ? reloadQuote : undefined}
              className={
                isAccepting || quoteChanged
                  ? `action-primary ${styles.button}`
                  : styles.dangerButton
              }
              disabled={isPending || submitted}
            >
              {responseLabel}
            </button>
            {!declineNeedsCompletion && !quoteChanged && (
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
            )}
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
