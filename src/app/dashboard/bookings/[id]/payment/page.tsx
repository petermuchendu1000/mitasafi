import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, Check, ChevronDown } from "lucide-react";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { formatVisitDateTime } from "@/lib/booking-time";
import { PAYABLE_BOOKING_STATUSES } from "@/lib/constants/booking";
import { getBookingById } from "@/lib/services/bookings";
import { getBookingPayments } from "@/lib/services/payments";
import { createClient } from "@/lib/supabase/server";
import type { PaymentTransactionStatus } from "@/types/payments";
import { PaymentForm, RefreshPaymentButton } from "./PaymentForm";
import styles from "./payment.module.css";

interface PageProps {
  params: Promise<{ id: string }>;
}

export const metadata: Metadata = {
  title: "Booking payment | MitaSafi",
  robots: { index: false, follow: false },
};

const paymentLabels: Record<PaymentTransactionStatus, string> = {
  pending: "Pending",
  processing: "Processing",
  completed: "Received",
  failed: "Failed",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

function formatAmount(amount: number, currency: string) {
  return `${currency} ${amount.toLocaleString("en-KE", { maximumFractionDigits: 2 })}`;
}

export default async function BookingPaymentPage({ params }: PageProps) {
  const { id: bookingId } = await params;
  const bookingPath = `/dashboard/bookings/${bookingId}`;
  const paymentPath = bookingPath + "/payment";
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(paymentPath)}`);

  const { booking, error } = await getBookingById(bookingId, user.id);
  if (error || !booking || booking.customer_id !== user.id) notFound();

  const { payments, error: paymentError } = await getBookingPayments(bookingId);
  const latest = payments[0];
  const receipt = payments.find((payment) => payment.status === "completed");
  const pending = payments.find(
    (payment) =>
      payment.status === "pending" || payment.status === "processing",
  );
  const refunded = latest?.status === "refunded" && !pending;
  const paid =
    !refunded && (Boolean(receipt) || booking.payment_status === "paid");
  const agreedPrice = booking.agreed_price ?? 0;
  const currency =
    receipt?.currency || pending?.currency || booking.currency || "KES";
  const amount = receipt?.amount ?? pending?.amount ?? agreedPrice;
  const promptAmount = pending && pending.collection_gateway !== "palpluss"
    ? Math.round(amount)
    : amount;
  const showMpesa =
    !paid &&
    !refunded &&
    !paymentError &&
    (pending
      ? pending.payment_method === "mpesa"
      : PAYABLE_BOOKING_STATUSES.includes(booking.status) &&
        Boolean(booking.provider_id) &&
        currency === "KES" &&
        promptAmount >= 1);
  const failed = latest?.status === "failed" || latest?.status === "cancelled";
  const shouldRecheck = Boolean(
    pending || paymentError || booking.status === "payment_pending",
  );
  const completedAt = formatVisitDateTime(receipt?.confirmed_at);

  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <a href="#booking-payment" className={homeStyles.skipLink}>
        Skip to payment
      </a>
      <HomeNavbar showBookings />
      <main id="booking-payment" tabIndex={-1} className={styles.wrap}>
        <header className={styles.heading}>
          <Link href={bookingPath} className={styles.back}>
            <ArrowLeft size={17} aria-hidden="true" /> Back to booking
          </Link>
          <h1>Booking payment</h1>
          <p className={styles.service}>
            {booking.service?.name || "Home service"}
          </p>
          {booking.provider?.business_name && (
            <p>{booking.provider.business_name}</p>
          )}
        </header>

        <section className={styles.summary} aria-labelledby="booking-amount">
          <h2 id="booking-amount">
            {pending ? "Payment amount" : "Agreed price"}
          </h2>
          <p className={styles.amount}>
            {amount > 0 ? formatAmount(amount, currency) : "Unavailable"}
          </p>
          {showMpesa && promptAmount !== amount && (
            <p className={styles.caption}>
              M-Pesa prompt amount: {formatAmount(promptAmount, currency)}
            </p>
          )}
          <p className={styles.caption}>
            Booking {booking.id.slice(0, 8).toUpperCase()}
          </p>
        </section>

        {paid ? (
          <section className={styles.section} aria-labelledby="receipt-title">
            <h2 id="receipt-title" className={styles.withIcon}>
              <Check size={20} aria-hidden="true" /> Payment received
            </h2>
            {(receipt?.mpesa_receipt_number || completedAt) && (
              <dl className={styles.receipt}>
                {receipt?.mpesa_receipt_number && (
                  <div>
                    <dt>M-Pesa receipt</dt>
                    <dd>{receipt.mpesa_receipt_number}</dd>
                  </div>
                )}
                {completedAt && (
                  <div>
                    <dt>Confirmed</dt>
                    <dd>
                      <time dateTime={receipt?.confirmed_at ?? undefined}>
                        {completedAt}
                      </time>
                    </dd>
                  </div>
                )}
              </dl>
            )}
            <Link href={bookingPath} className={styles.secondary}>
              View booking
            </Link>
          </section>
        ) : refunded ? (
          <section className={styles.section}>
            <h2>Payment refunded</h2>
            <Link href={bookingPath} className={styles.secondary}>
              View booking
            </Link>
          </section>
        ) : showMpesa ? (
          <PaymentForm
            key={
              pending?.id ??
              (latest ? `${latest.id}:${latest.status}` : bookingId)
            }
            bookingId={bookingId}
            amount={promptAmount}
            defaultPhone={(pending ? pending.mpesa_phone : user.phone) || ""}
            pendingPaymentId={pending?.id}
            previousFailure={
              failed && !pending
                ? latest.failure_reason ||
                  "The previous payment was not completed. You can try again."
                : undefined
            }
          />
        ) : (
          <section className={styles.section} aria-labelledby="payment-state">
            <h2 id="payment-state">
              {pending
                ? "Payment is processing"
                : shouldRecheck
                  ? "Payment status unavailable"
                  : "Payment unavailable"}
            </h2>
            <p className={styles.copy}>
              {shouldRecheck
                ? "Check the payment status before trying again."
                : "Open your booking to see what you can do next."}
            </p>
            {shouldRecheck ? (
              <RefreshPaymentButton />
            ) : (
              <Link href={bookingPath} className={styles.secondary}>
                View booking
              </Link>
            )}
          </section>
        )}

        {payments.length > 0 && (
          <details className={styles.history}>
            <summary>
              Payment history <ChevronDown size={17} aria-hidden="true" />
            </summary>
            <ul>
              {payments.map((payment) => (
                <li key={payment.id}>
                  <div>
                    <p>
                      {formatAmount(
                        payment.amount,
                        payment.currency || currency,
                      )}
                    </p>
                    <p className={styles.caption}>
                      {formatVisitDateTime(
                        payment.confirmed_at ?? payment.created_at,
                      )}
                    </p>
                    {payment.mpesa_receipt_number && (
                      <p className={styles.caption}>
                        {payment.mpesa_receipt_number}
                      </p>
                    )}
                  </div>
                  <span>{paymentLabels[payment.status]}</span>
                </li>
              ))}
            </ul>
          </details>
        )}
      </main>
    </div>
  );
}
