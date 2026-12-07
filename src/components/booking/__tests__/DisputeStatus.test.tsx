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
  ["processed", "Processed", "Processed amount"],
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
