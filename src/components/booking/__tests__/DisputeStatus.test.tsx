import { render, screen } from "@testing-library/react";
import type { BookingDispute } from "@/types/bookings";
import { DisputeStatusView } from "../DisputeStatus";

const report: BookingDispute = {
  id: "dispute-id",
  booking_id: "booking-id",
  reported_by: "customer-id",
  reported_by_role: "customer",
  dispute_type: "pricing",
  severity: "medium",
  description: "The price differed from the agreed quote.",
  evidence_urls: null,
  desired_resolution: "partial_refund",
  status: "resolved",
  resolution: "Review complete.",
  resolved_by: null,
  resolved_at: "2026-12-06T11:00:00Z",
  refund_amount: 2400,
  refund_status: null,
  created_at: "2026-12-06T09:00:00Z",
  updated_at: "2026-12-06T11:00:00Z",
};

it.each([
  ["pending", "Under review", "Proposed refund"],
  ["rejected", "Declined", "Proposed refund"],
  ["approved", "Approved", "Approved amount"],
  ["processed", "Previously recorded", "Recorded amount"],
] as const)(
  "shows a distinct %s state and displays the amount clearly",
  (refundStatus, label, amountLabel) => {
    render(
      <DisputeStatusView
        dispute={{ ...report, refund_status: refundStatus }}
      />,
    );

    expect(screen.getByText("Refund").parentElement).toHaveTextContent(label);
    expect(screen.getByText(amountLabel + " · KES 2,400")).toBeVisible();
  },
);

it("keeps approval separate from payment confirmation", () => {
  render(
    <DisputeStatusView
      dispute={{
        ...report,
        refund_status: "approved",
        refund_confirmed_at: "2026-12-11T22:10:00Z",
      }}
    />,
  );

  expect(screen.getByText("Waiting for payment confirmation.")).toBeVisible();
  expect(screen.queryByText(/Payment confirmed/)).not.toBeInTheDocument();
  expect(screen.queryByText("12 Dec 2026")).not.toBeInTheDocument();
});

it("shows the confirmed refund amount and Nairobi date together", () => {
  const confirmedAt = "2026-12-11T22:10:00Z";
  render(
    <DisputeStatusView
      dispute={{
        ...report,
        refund_status: "processed",
        refund_amount: 2400.25,
        refund_confirmed_at: confirmedAt,
      }}
    />,
  );

  expect(screen.getByText("Refund").parentElement).toHaveTextContent(
    "Payment confirmed",
  );
  expect(screen.getByText("Refunded amount · KES 2,400.25")).toBeVisible();
  expect(screen.getByText("12 Dec 2026")).toHaveAttribute(
    "datetime",
    confirmedAt,
  );
});

it.each([undefined, "invalid"] as const)(
  "does not claim delivery when the confirmation date is %s",
  (refund_confirmed_at) => {
    render(
      <DisputeStatusView
        dispute={{
          ...report,
          refund_status: "processed",
          refund_confirmed_at,
        }}
      />,
    );

    expect(screen.getByText("Refund").parentElement).toHaveTextContent(
      "Previously recorded",
    );
    expect(
      screen.getByText("Payment confirmation is unavailable for this record."),
    ).toBeVisible();
    expect(screen.queryByText(/Payment confirmed/)).not.toBeInTheDocument();
  },
);

it("shows the review note only when a refund exists", () => {
  const reason = "The receipt covers a different booking.";
  const { rerender } = render(
    <DisputeStatusView dispute={{ ...report, refund_review_reason: reason }} />,
  );

  expect(screen.queryByText(reason)).not.toBeInTheDocument();
  rerender(
    <DisputeStatusView
      dispute={{
        ...report,
        refund_status: "rejected",
        refund_review_reason: reason,
      }}
    />,
  );
  expect(screen.getByText(reason)).toBeVisible();
});
