import { paymentMethodLabels } from "@/lib/landlord/labels";
import { toCsv } from "@/lib/landlord/reports";
import type {
  OtherPayment,
  Statement,
  StatementLease,
  StatementRentPayment,
} from "@/lib/landlord/statement";

export interface StatementEntry {
  lease: StatementLease;
  statement: Statement;
  status: string;
  currency?: string | null;
  depositStatus?: string | null;
  depositRefunded?: number | null;
  agreedEndDate?: string | null;
}

const numberFormat = new Intl.NumberFormat("en-KE", {
  maximumFractionDigits: 2,
});
const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

export function amountLabel(amount: number, currency?: string | null) {
  return [currency, numberFormat.format(amount)].filter(Boolean).join(" ");
}

export function dateLabel(date?: string | null) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Date unavailable";
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf())
    ? dateFormat.format(parsed)
    : "Date unavailable";
}

export function leaseLabel(lease: StatementLease) {
  const unit =
    lease.unit_label && lease.unit_label !== "—"
      ? `Unit ${lease.unit_label}`
      : "";
  return [unit, lease.building_label].filter(Boolean).join(" · ") || "Lease";
}

export function paymentMethod(method: string | null) {
  return method
    ? (paymentMethodLabels[method] ?? method.replaceAll("_", " "))
    : "";
}

const depositLabels: Record<string, string> = {
  pending: "Pending",
  held: "Held",
  partially_refunded: "Partially refunded",
  refunded: "Refunded",
};

export function depositLabel(status?: string | null) {
  return status
    ? (depositLabels[status] ?? "Status unavailable")
    : "Status unavailable";
}

export function hasDepositRecords(entry: StatementEntry) {
  return (
    entry.statement.depositHeld > 0 ||
    entry.statement.depositPayments.length > 0 ||
    (entry.depositRefunded ?? 0) > 0
  );
}

const allocationReasons: Record<
  NonNullable<StatementRentPayment["reason"]>,
  string
> = {
  unassigned: "No rent month recorded",
  outside_lease: "Outside lease dates",
  before_window: "Earlier than the months shown",
  future_period: "Later than the statement date",
  bill_not_issued: "No issued bill for this month",
  lease_end_unknown: "Lease end date unavailable",
};

export function allocationLabel(reason: StatementRentPayment["reason"]) {
  return reason ? allocationReasons[reason] : "";
}

export function statementCsv(
  entry: StatementEntry,
  tenant: string,
  date: string,
) {
  const { currency, lease, statement } = entry;
  const rows: (string | number | null | undefined)[][] = [
    [
      "Statement",
      "Lease summary",
      "",
      date,
      currency,
      "",
      "",
      "",
      "",
      "",
      "",
      `${tenant} · ${leaseLabel(lease)} · Lease ${lease.id}`,
    ],
    ...statement.lines.map((line) => [
      line.billId ? "Bill" : "Month",
      "Rent",
      line.period,
      "",
      line.currency ?? currency,
      line.charged,
      line.paid,
      line.balance,
      "",
      "",
      "",
      line.billId
        ? [
            `Due ${line.dueOn}`,
            `Bill ${line.billId}`,
            line.credit ? `Overpayment recorded ${line.credit}` : undefined,
          ]
            .filter(Boolean)
            .join(" · ")
        : "Amount paid for this month",
      line.creditApplied || "",
    ]),
  ];
  const legacy = statement.lines.filter(({ billId }) => !billId);
  const issued = statement.issuedBalances ?? [];
  if (legacy.length > 0) {
    rows.push([
      "Total",
      "Rent",
      `${legacy[0].period} to ${legacy.at(-1)!.period}`,
      "",
      currency,
      statement.totalCharged,
      statement.totalPaid,
      statement.closingBalance,
      "",
      "",
      "",
      issued.length
        ? "Rent history before automatic billing"
        : "Totals for the months shown",
    ]);
  } else if (issued.length === 0) {
    rows.push([
      "Note",
      "Rent",
      "",
      "",
      currency,
      "",
      "",
      "",
      "",
      "",
      "",
      statement.billingEndUnknown
        ? "No rent balance calculated because the lease end date is unavailable"
        : statement.billingStartsOn && statement.billingStartsOn <= date
          ? "No rent bills issued yet"
          : "No monthly rent balance available",
    ]);
  }
  for (const totals of issued) {
    rows.push([
      "Total",
      "Issued rent bills",
      "",
      "",
      totals.currency,
      totals.totalRent,
      totals.paid,
      totals.remaining,
      "",
      "",
      "",
      "Totals for issued bills",
      totals.creditApplied || "",
      totals.availableCredit || "",
      totals.heldCredit || "",
    ]);
  }

  function addPayment(
    payment: OtherPayment | StatementRentPayment,
    period = "",
    detail = "",
  ) {
    rows.push([
      "Payment",
      payment.label,
      period,
      payment.date,
      "period" in payment ? (payment.currency ?? currency) : currency,
      "",
      payment.amount,
      "",
      paymentMethod(payment.method),
      payment.receipt,
      payment.paymentReference,
      detail,
    ]);
  }

  for (const payment of statement.rentPayments)
    addPayment(
      payment,
      payment.period ?? "",
      "Original confirmed payment amount",
    );
  for (const payment of [
    ...statement.unallocated,
    ...statement.outsidePeriodPayments,
  ]) {
    addPayment(payment, payment.period ?? "", allocationLabel(payment.reason));
  }
  if (hasDepositRecords(entry)) {
    rows.push([
      "Lease term",
      "Deposit",
      "",
      "",
      currency,
      "",
      statement.depositHeld,
      "",
      "",
      "",
      "",
      `Deposit amount on the lease · ${depositLabel(entry.depositStatus)}`,
    ]);
    if (
      typeof entry.depositRefunded === "number" &&
      entry.depositRefunded > 0
    ) {
      rows.push([
        "Lease term",
        "Deposit refunded",
        "",
        "",
        currency,
        "",
        entry.depositRefunded,
        "",
        "",
        "",
        "",
        "Refund amount on the lease",
      ]);
    }
  }
  for (const payment of [...statement.depositPayments, ...statement.other])
    addPayment(payment);
  if (statement.unconfirmedCount > 0) {
    rows.push([
      "Note",
      "Unconfirmed payments",
      "",
      "",
      currency,
      "",
      "",
      "",
      "",
      "",
      "",
      `${statement.unconfirmedCount} excluded from balances`,
    ]);
  }
  return toCsv(
    [
      "Record",
      "Category",
      "Rent month",
      "Payment date",
      "Currency",
      "Rent",
      "Amount",
      "Balance after month",
      "Payment method",
      "Receipt",
      "Reference",
      "Details",
      "Credit applied",
      "Credit available",
      "Credit under review",
    ],
    rows.map((row) => [
      ...row,
      ...Array.from({ length: 15 - row.length }, () => ""),
    ]),
  );
}
