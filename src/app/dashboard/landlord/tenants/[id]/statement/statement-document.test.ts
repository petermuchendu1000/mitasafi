import {
  buildStatement,
  type StatementLease,
  type StatementPayment,
} from "@/lib/landlord/statement";
import { amountLabel, dateLabel, statementCsv } from "./statement-document";

const today = { year: 2026, month: 12, day: 7 };
const lease: StatementLease = {
  id: "lease-b12",
  unit_label: "B12",
  building_label: "Maple Court",
  start_date: "2026-12-01",
  end_date: null,
  monthly_rent: 1_000.25,
  rent_due_day: 5,
  grace_period_days: 0,
  deposit_amount: 400,
};

test("CSV reports issued totals separately while preserving per-bill amounts and due dates", () => {
  const statement = buildStatement(lease, [], today, 36, {
    startsOn: "2026-12-01",
    bills: [
      {
        id: "bill-a",
        amount: 4300.25,
        currency: "KES",
        periodStart: "2026-12-01",
        dueOn: "2026-12-05",
        graceEndsOn: "2026-12-09",
      },
    ],
  });
  const csv = statementCsv(
    { lease, status: "active", currency: "USD", statement },
    "Jordan N.",
    "2026-12-07",
  );
  expect(csv).toContain(
    "Bill,Rent,Dec 2026,,KES,4300.25,0,4300.25,,,,Due 2026-12-05 · Bill bill-a",
  );
  expect(csv).toContain("Total,Issued rent bills,,,KES,4300.25,0,4300.25");
  expect(csv).not.toContain("Total,Rent");
});

function payment(
  id: string,
  overrides: Partial<StatementPayment> = {},
): StatementPayment {
  return {
    id,
    amount: 1_000.5,
    payment_type: "rent",
    status: "confirmed",
    period_year: 2026,
    period_month: 12,
    payment_date: "2026-12-05",
    payment_method: "mpesa",
    reference_number: "R123456ABCDE",
    mpesa_receipt: "RLT000ABCD",
    ...overrides,
  };
}

test("exports original cash once and separates applied, available, and held rent credit", () => {
  const bill = {
    id: "paid",
    amount: 1000,
    currency: "KES",
    periodStart: "2026-11-01",
    dueOn: "2026-11-05",
    graceEndsOn: "2026-11-05",
  };
  const statement = buildStatement(
    lease,
    [payment("overpayment", { amount: 1300.5, period_month: 11 })],
    today,
    36,
    {
      startsOn: "2026-11-01",
      bills: [
        bill,
        {
          ...bill,
          id: "receiving",
          periodStart: "2026-12-01",
          dueOn: "2026-12-05",
          graceEndsOn: "2026-12-05",
          creditApplied: 200.25,
        },
      ],
      creditBalances: [{ currency: "KES", available: 75, held: 25.25 }],
    },
  );
  expect(statement.issuedBalances).toEqual([
    {
      currency: "KES",
      totalRent: 2000,
      paid: 1000,
      remaining: 799.75,
      credit: 300.5,
      creditApplied: 200.25,
      availableCredit: 75,
      heldCredit: 25.25,
    },
  ]);
  expect(statement.rentPayments.map(({ amount }) => amount)).toEqual([1300.5]);
  const csv = statementCsv(
    { lease, status: "active", currency: "KES", statement },
    "Jordan N.",
    "2026-12-07",
  );
  expect(csv).toContain("Credit applied,Credit available,Credit under review");
  expect(csv).toContain(
    "Total,Issued rent bills,,,KES,2000,1000,799.75,,,,Totals for issued bills,200.25,75,25.25",
  );
  expect(csv.match(/1300\.5/g)).toHaveLength(1);
});

test("exports exact credit as a number and preserves both payment identifiers", () => {
  const statement = buildStatement(lease, [payment("rent")], today);
  const csv = statementCsv(
    { lease, status: "active", currency: "KES", statement },
    "=1+1",
    "2026-12-07",
  );
  expect(csv).toContain("KES,1000.25,1000.5,-0.25,");
  expect(csv).toContain("M-Pesa,RLT000ABCD,R123456ABCDE");
  expect(csv).toContain("'=1+1 · Unit B12");
  expect(amountLabel(-0.25, "KES")).toBe("KES -0.25");
  expect(dateLabel("2026-12-07")).toBe("7 Dec 2026");
});

test("receipt-only statements export their payments without a zero balance", () => {
  const statement = buildStatement(
    lease,
    [
      payment("unassigned", {
        period_month: null,
        amount: 100,
        mpesa_receipt: "Unassigned receipt",
      }),
      payment("deposit", {
        payment_type: "deposit",
        amount: 400,
        mpesa_receipt: "Deposit receipt",
      }),
      payment("water", {
        payment_type: "water",
        amount: 25,
        mpesa_receipt: "Water receipt",
      }),
      payment("pending", {
        status: "pending",
        mpesa_receipt: "Pending receipt",
      }),
    ],
    today,
  );
  const csv = statementCsv(
    {
      lease,
      status: "active",
      currency: "USD",
      depositStatus: "partially_refunded",
      depositRefunded: 200,
      statement,
    },
    "Jordan N.",
    "2026-12-07",
  );
  expect(csv).toContain("Unassigned receipt");
  expect(csv).toContain("No rent month recorded");
  expect(csv).toContain("Deposit receipt");
  expect(csv).toContain("Water receipt");
  expect(csv).toContain("USD,,200,");
  expect(csv).toContain("1 excluded from balances");
  expect(csv).toContain("No monthly rent balance available");
  expect(csv).not.toContain("Pending receipt");
  expect(csv).not.toContain("Total,Rent");
});
