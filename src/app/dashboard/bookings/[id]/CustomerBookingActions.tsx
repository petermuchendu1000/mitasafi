"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/ui";
import {
  CUSTOMER_LIFECYCLE_TRANSITIONS,
  PAYABLE_BOOKING_STATUSES,
  REVIEWABLE_BOOKING_STATUSES,
} from "@/lib/constants/booking";
import {
  cancelBookingAsCustomer,
  customerConfirmCompletion,
} from "@/lib/services/booking-lifecycle";
import type { BookingStatus } from "@/types/bookings";
import styles from "./booking-detail.module.css";

interface CustomerBookingActionsProps {
  bookingId: string;
  bookingStatus: BookingStatus;
  hasReview?: boolean;
  hasAgreedPrice: boolean;
  hasPaymentReceipt: boolean;
}

export function CustomerBookingActions({
  bookingId,
  bookingStatus,
  hasReview = false,
  hasAgreedPrice,
  hasPaymentReceipt,
}: CustomerBookingActionsProps) {
  const router = useRouter();
  const { success: showSuccess, error: showError } = useToast();
  const [isPending, startTransition] = useTransition();
  const [showCancelForm, setShowCancelForm] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const cancelToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (showCancelForm) reasonInput.current?.focus();
  }, [showCancelForm]);

  const bookingPath = `/dashboard/bookings/${bookingId}`;
  const transitions = CUSTOMER_LIFECYCLE_TRANSITIONS[bookingStatus] ?? [];
  const canConfirm = transitions.some(
    (item) => item.toStatus === "customer_confirmed",
  );
  const canCancel = transitions.some(
    (item) => item.toStatus === "cancelled_customer",
  );

  function confirmCompletion() {
    setError(null);
    startTransition(async () => {
      const result = await customerConfirmCompletion(bookingId);
      if (result.success) {
        showSuccess("Job confirmed", "Thank you. The job is now complete.");
        router.refresh();
        return;
      }
      const message = result.error || "Failed to confirm completion.";
      showError("Couldn’t confirm completion", message);
      setError(message);
    });
  }

  function closeCancelForm() {
    setShowCancelForm(false);
    setReason("");
    setError(null);
  }

  function cancelBooking() {
    const cancelReason = reason.trim();
    if (!cancelReason) {
      setError("Please enter a reason for cancellation.");
      reasonInput.current?.focus();
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await cancelBookingAsCustomer(bookingId, cancelReason);
      if (result.success) {
        closeCancelForm();
        showSuccess("Booking cancelled");
        router.refresh();
        return;
      }
      const message = result.error || "Failed to cancel booking.";
      showError("Couldn’t cancel booking", message);
      setError(message);
    });
  }

  if (bookingStatus === "disputed") {
    return (
      <div className={styles.bookingActions}>
        <Link href={`${bookingPath}/dispute`} className={styles.outlineButton}>
          View dispute
        </Link>
      </div>
    );
  }

  const paymentAction = hasPaymentReceipt
    ? "View payment receipt"
    : bookingStatus === "payment_pending"
      ? "Check payment status"
      : hasAgreedPrice && PAYABLE_BOOKING_STATUSES.includes(bookingStatus)
        ? bookingStatus === "payment_failed"
          ? "Retry payment"
          : "Pay for service"
        : null;
  const canReview = REVIEWABLE_BOOKING_STATUSES.includes(bookingStatus);
  const reviewIsPrimary =
    canReview && !hasReview && (!paymentAction || hasPaymentReceipt);
  if (paymentAction || canReview) {
    return (
      <div className={`${styles.bookingActions} ${styles.actionButtons}`}>
        {paymentAction && (
          <Link
            href={`${bookingPath}/payment`}
            className={
              reviewIsPrimary ? styles.outlineButton : styles.primaryButton
            }
          >
            {paymentAction}
          </Link>
        )}
        {canReview &&
          (hasReview ? (
            <p className={styles.actionMessage}>
              You’ve reviewed this service. Thank you for your feedback.
            </p>
          ) : (
            <Link
              href={`${bookingPath}/review`}
              className={
                reviewIsPrimary ? styles.primaryButton : styles.outlineButton
              }
            >
              Leave a review
            </Link>
          ))}
      </div>
    );
  }

  if (!canConfirm && !canCancel) return null;

  return (
    <div className={styles.bookingActions}>
      {canConfirm && (
        <div className={styles.actionButtons}>
          <button
            type="button"
            onClick={confirmCompletion}
            disabled={isPending}
            className={styles.primaryButton}
          >
            {isPending ? "Confirming…" : "Confirm completion"}
          </button>
          <Link
            href={`${bookingPath}/dispute`}
            className={styles.outlineButton}
          >
            Raise a dispute
          </Link>
        </div>
      )}
      {canCancel &&
        (showCancelForm ? (
          <form
            className={styles.actionBox}
            onSubmit={(event) => {
              event.preventDefault();
              cancelBooking();
            }}
          >
            <h3>Cancel this booking?</h3>
            <label htmlFor="cancellation-reason">Reason for cancellation</label>
            <textarea
              id="cancellation-reason"
              ref={reasonInput}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              disabled={isPending}
            />
            <div className={styles.actionButtons}>
              <button
                type="submit"
                disabled={isPending}
                className={styles.dangerButton}
              >
                {isPending ? "Cancelling…" : "Confirm cancellation"}
              </button>
              <button
                type="button"
                onClick={() => {
                  closeCancelForm();
                  requestAnimationFrame(() => cancelToggle.current?.focus());
                }}
                disabled={isPending}
                className={styles.outlineButton}
              >
                Keep booking
              </button>
            </div>
          </form>
        ) : (
          <button
            type="button"
            ref={cancelToggle}
            onClick={() => setShowCancelForm(true)}
            className={styles.dangerButton}
          >
            Cancel booking
          </button>
        ))}
      {error && (
        <p className={styles.actionError} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
