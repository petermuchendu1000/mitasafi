import {
  buildStatement,
  type StatementLease,
  type StatementPayment,
} from "../statement";

const TODAY = { year: 2026, month: 11, day: 20 };

function lease(over: Partial<StatementLease> = {}): StatementLease {
  return {
    id: "l1",
    unit_label: "A1",
    building_label: "Riverside",
    start_date: "2026-06-01",
    end_date: "2027-05-31",
    monthly_rent: 30000,
    rent_due_day: 5,
    grace_period_days: 5,
    deposit_amount: 60000,
    ...over,
  };
}

let n = 0;
function pay(over: Partial<StatementPayment> = {}): StatementPayment {
  n += 1;
  return {
    id: `p${n}`,
    amount: 30000,
    payment_type: "rent",
    status: "confirmed",
    period_year: 2026,
    period_month: 6,
    payment_date: "2026-06-05",
    payment_method: "mpesa",
    reference_number: null,
    mpesa_receipt: null,
    ...over,
  };
}

test("issued bills preserve their terms and retain credits without cancelling another bill", () => {
  const first = {
    id: "bill-a",
    periodStart: "2026-09-01",
    dueOn: "2026-09-02",
    graceEndsOn: "2026-09-06",
    amount: 1200.25,
    currency: "KES",
  };
  const last = {
    ...first,
    id: "bill-b",
    periodStart: "2026-11-01",
    dueOn: "2026-11-07",
    graceEndsOn: "2026-11-10",
    amount: 1400.75,
  };
  const statement = buildStatement(
    lease({ monthly_rent: 9000 }),
    [
      pay({ period_month: 6, amount: 9000 }),
      pay({ period_month: 9, amount: 1300.25, payment_date: "2026-09-02" }),
      pay({ period_month: 10, amount: 8999, payment_date: "2026-10-09" }),
      pay({ period_month: 11, amount: 500, payment_date: "2026-11-11" }),
      pay({ period_month: 11, amount: 500, payment_date: "2026-11-21" }),
    ],
    TODAY,
    36,
    { startsOn: "2026-09-01", bills: [last, first] },
  );
  expect(statement.lines.map((line) => line.period)).toEqual([
    "Jun 2026",
    "Jul 2026",
    "Aug 2026",
    "Sep 2026",
    "Nov 2026",
  ]);
  expect(statement.lines.at(-1)).toMatchObject({
    billId: "bill-b",
    charged: 1400.75,
    paid: 500,
    balance: 900.75,
    dueOn: "2026-11-07",
    graceEndsOn: "2026-11-10",
  });
  expect(statement.legacyBalance).toBe(18_000);
  expect(statement.issuedBalances).toEqual([
    {
      currency: "KES",
      totalRent: 2601,
      paid: 1700.25,
      remaining: 900.75,
      credit: 100,
    },
  ]);
  expect(statement.outsidePeriodPayments).toEqual([
    expect.objectContaining({ reason: "bill_not_issued", amount: 8999 }),
    expect.objectContaining({ reason: "future_period", amount: 500 }),
  ]);
});

test("a cutover can begin with unpaid bills, including out-of-window and mixed-currency bills", () => {
  const initial = {
    id: "bill-older",
    periodStart: "2025-10-01",
    dueOn: "2025-10-02",
    graceEndsOn: "2025-10-06",
    amount: 110.25,
    currency: "KES",
  };
  const later = {
    ...initial,
    id: "bill-new",
    periodStart: "2026-11-01",
    dueOn: "2026-11-02",
    graceEndsOn: "2026-11-06",
    amount: 200,
    currency: "USD",
  };
  const statement = buildStatement(
    lease({ billingEndUnknown: true }),
    [],
    TODAY,
    2,
    { startsOn: "2025-10-01", bills: [later, initial] },
  );
  expect(statement.lines.map((line) => line.balance)).toEqual([110.25, 200]);
  expect(statement.issuedBalances).toEqual([
    {
      currency: "KES",
      totalRent: 110.25,
      paid: 0,
      remaining: 110.25,
      credit: 0,
    },
    { currency: "USD", totalRent: 200, paid: 0, remaining: 200, credit: 0 },
  ]);
  expect(statement.legacyBalance).toBe(0);
});

describe("the rent ledger", () => {
  it("charges each month from the first recorded rent, with a running balance", () => {
    const s = buildStatement(
      lease(),
      [
        pay({ period_month: 6, amount: 30000 }),
        pay({ period_month: 7, amount: 30000 }),
        pay({ period_month: 8, amount: 10000 }),
      ],
      TODAY,
    );
    expect(s.lines.map((l) => l.period)).toEqual([
      "Jun 2026",
      "Jul 2026",
      "Aug 2026",
      "Sep 2026",
      "Oct 2026",
      "Nov 2026",
    ]);
    // Jun/Jul settled, Aug short 20,000, Sep/Oct/Nov unpaid.
    expect(s.lines.map((l) => l.balance)).toEqual([
      0, 0, 20000, 50000, 80000, 110000,
    ]);
    expect(s.closingBalance).toBe(110000);
  });

  it("NEVER charges a month before the first recorded rent", () => {
    // The tenancy began in February; the landlord started recording in
    // August. February to July are months with no records, not arrears.
    // Charging them would put 180,000 of invented debt in a document
    // handed to the tenant.
    const s = buildStatement(
      lease({ start_date: "2026-02-01" }),
      [pay({ period_month: 8, amount: 30000 })],
      TODAY,
    );
    expect(s.lines[0].period).toBe("Aug 2026");
    expect(s.from).toBe("Aug 2026");
    expect(s.totalCharged).toBe(120000); // Aug, Sep, Oct, Nov
  });

  it("produces no ledger at all when nothing has ever been recorded", () => {
    const s = buildStatement(lease(), [], TODAY);
    expect(s.lines).toEqual([]);
    expect(s.from).toBeNull();
    expect(s.closingBalance).toBe(0);
    expect(s.totalCharged).toBe(0);
  });

  it("shows a credit as a negative balance rather than clamping it to zero", () => {
    // A tenant who overpays is owed that money. Clamping would quietly
    // keep it.
    const s = buildStatement(
      lease(),
      [pay({ period_month: 6, amount: 50000 })],
      TODAY,
    );
    expect(s.lines[0].balance).toBe(-20000);
  });

  it("stops charging after the lease ends", () => {
    const s = buildStatement(
      lease({ end_date: "2026-08-31" }),
      [pay({ period_month: 6, amount: 30000 })],
      TODAY,
    );
    expect(s.lines.map((l) => l.period)).toEqual([
      "Jun 2026",
      "Jul 2026",
      "Aug 2026",
    ]);
    expect(s.to).toBe("Aug 2026");
  });
});

describe("accounting for every payment", () => {
  it("lists a confirmed rent payment that has NO period, instead of dropping it", () => {
    // The arrears and collections reports skip these, correctly, because
    // they answer "what is owed this month". A statement cannot: the
    // tenant knows they sent it, and a missing payment discredits every
    // other figure on the page.
    const s = buildStatement(
      lease(),
      [
        pay({ period_month: 6, amount: 30000 }),
        pay({
          period_year: null,
          period_month: null,
          amount: 17500,
          mpesa_receipt: "SFG12ABCDE",
        }),
      ],
      TODAY,
    );
    expect(s.unallocated).toHaveLength(1);
    expect(s.unallocatedTotal).toBe(17500);
    expect(s.unallocated[0].reference).toBe("SFG12ABCDE");
    // And it is NOT silently applied to a month.
    expect(s.totalPaid).toBe(30000);
  });

  it("keeps non-rent payments out of the rent balance but on the statement", () => {
    const s = buildStatement(
      lease(),
      [
        pay({ period_month: 6, amount: 30000 }),
        pay({ payment_type: "water", amount: 1500, period_month: 6 }),
        pay({ payment_type: "service_charge", amount: 2500, period_month: 6 }),
      ],
      TODAY,
    );
    expect(s.other.map((o) => o.label).sort()).toEqual([
      "Service charge",
      "Water",
    ]);
    expect(s.otherTotal).toBe(4000);
    // June's rent is settled by the 30,000 alone; the water payment must
    // not make it look overpaid.
    expect(s.lines[0].balance).toBe(0);
  });

  it("never lets a deposit settle rent", () => {
    const s = buildStatement(
      lease(),
      [
        pay({ period_month: 6, amount: 30000 }),
        pay({ payment_type: "deposit", amount: 60000, period_month: 7 }),
      ],
      TODAY,
    );
    expect(s.lines[1]).toMatchObject({ period: "Jul 2026", paid: 0 });
    expect(s.depositHeld).toBe(60000);
  });

  it("ignores an unconfirmed payment but says how many there were", () => {
    // A pending payment is a promise. Counting it would tell the tenant
    // they are square when the money has not arrived.
    const s = buildStatement(
      lease(),
      [
        pay({ period_month: 6, amount: 30000 }),
        pay({ period_month: 7, amount: 30000, status: "pending" }),
      ],
      TODAY,
    );
    expect(s.lines[1]).toMatchObject({ period: "Jul 2026", paid: 0 });
    expect(s.unconfirmedCount).toBe(1);
  });

  it("preserves the receipt and merchant reference for each confirmed rent transfer", () => {
    const s = buildStatement(
      lease(),
      [
        pay({
          amount: 12000.25,
          payment_date: "2026-06-05",
          reference_number: "R12AB34567CD",
          mpesa_receipt: "SFG12ABCDE",
        }),
        pay({
          amount: 17999.75,
          payment_method: "bank",
          reference_number: "BANK-22",
        }),
        pay({ amount: 5000, status: "reversed" }),
      ],
      TODAY,
    );
    expect(s.rentPayments).toMatchObject([
      {
        method: "mpesa",
        receipt: "SFG12ABCDE",
        paymentReference: "R12AB34567CD",
        reference: "SFG12ABCDE",
        date: "2026-06-05",
        amount: 12000.25,
        period: "Jun 2026",
        periodKey: "2026-6",
        reason: null,
      },
      {
        method: "bank",
        receipt: null,
        paymentReference: "BANK-22",
        amount: 17999.75,
      },
    ]);
    expect(s.lines[0]).toMatchObject({
      period: "Jun 2026",
      paid: 30000,
      balance: 0,
    });
  });

  it("never hides confirmations with older, upcoming, or out-of-lease allocations", () => {
    const s = buildStatement(
      lease({ start_date: "2026-04-01", end_date: "2026-10-31" }),
      [
        pay({ period_month: 3 }),
        pay({ period_month: 5 }),
        pay({ period_month: 9 }),
        pay({ period_month: 11 }),
        pay({ period_month: 12 }),
        pay({ period_month: 99, mpesa_receipt: "SFG22ABCDE" }),
      ],
      TODAY,
      3,
    );
    expect(s.outsidePeriodPayments).toMatchObject([
      { period: "Mar 2026", reason: "outside_lease" },
      { period: "May 2026", reason: "before_window" },
      { period: "Nov 2026", reason: "outside_lease" },
      { period: "Dec 2026", reason: "future_period" },
    ]);
    expect(s.unallocated).toMatchObject([
      { period: null, reason: "unassigned", reference: "SFG22ABCDE" },
    ]);
    expect(s.rentPayments.map((p) => p.period)).toEqual(["Sep 2026"]);
    expect(s.lines.map((l) => l.period)).toEqual(["Sep 2026", "Oct 2026"]);
    expect(s.totalPaid).toBe(30000);
  });

  it("does not use a receipt before move-in to infer a start for rent charges", () => {
    const s = buildStatement(lease(), [pay({ period_month: 3 })], TODAY);
    expect(s.lines).toEqual([]);
    expect(s.totalCharged).toBe(0);
    expect(s.outsidePeriodPayments).toMatchObject([
      { period: "Mar 2026", reason: "outside_lease" },
    ]);
  });

  it("shows payment evidence without projecting charges for a lease with no recorded end", () => {
    const s = buildStatement(
      lease({ end_date: null, billingEndUnknown: true }),
      [pay(), pay({ payment_type: "deposit" })],
      TODAY,
    );
    expect(s.billingEndUnknown).toBe(true);
    expect(s.lines).toEqual([]);
    expect(s.outsidePeriodPayments).toMatchObject([
      { period: "Jun 2026", reason: "lease_end_unknown" },
    ]);
    expect(s.depositPayments).toHaveLength(1);
  });

  it("closes a fully paid fractional balance without leaving rounding residue", () => {
    const s = buildStatement(
      lease({ monthly_rent: 0.3, end_date: "2026-06-30" }),
      [pay({ amount: 0.1 }), pay({ amount: 0.2 })],
      TODAY,
    );
    expect(s.lines[0]).toMatchObject({ charged: 0.3, paid: 0.3, balance: 0 });
    expect(s.closingBalance).toBe(0);
  });
});

describe("it agrees with the rest of the product", () => {
  it("uses the same mid-month move-in rule as every other screen", () => {
    // A tenant who moved in on the 23rd does not owe rent that was due on
    // the 5th of that month. rentStatusForPeriod knows that; a statement
    // that recomputed the charge by hand would not.
    const s = buildStatement(
      lease({ start_date: "2026-06-23" }),
      [pay({ period_month: 6, amount: 1 })],
      TODAY,
    );
    expect(s.lines[0].period).toBe("Jun 2026");
    expect(s.lines[0].charged).toBe(30000);
  });

  it("totals charged and paid consistently with the lines", () => {
    const s = buildStatement(
      lease(),
      [pay({ period_month: 6 }), pay({ period_month: 7, amount: 5000 })],
      TODAY,
    );
    expect(s.totalCharged).toBe(s.lines.reduce((n, l) => n + l.charged, 0));
    expect(s.totalPaid).toBe(s.lines.reduce((n, l) => n + l.paid, 0));
    expect(s.closingBalance).toBe(s.totalCharged - s.totalPaid);
    expect(s.closingBalance).toBe(s.lines[s.lines.length - 1].balance);
  });
});

describe("the deposit appears exactly once", () => {
  it("does not list a deposit payment among the other amounts", () => {
    // Shown as "Deposit held 60,000" AND again as a 60,000 payment, the
    // statement reads as 120,000 to the tenant holding it. Found by
    // reading the rendered page, not by a failing assertion.
    const s = buildStatement(
      lease(),
      [
        pay({ period_month: 6, amount: 30000 }),
        pay({
          payment_type: "deposit",
          amount: 60000,
          period_month: null,
          period_year: null,
        }),
      ],
      TODAY,
    );
    expect(s.other).toEqual([]);
    expect(s.depositPayments).toHaveLength(1);
    expect(s.depositPaid).toBe(60000);
    expect(s.depositHeld).toBe(60000);
  });

  it("keeps the lease figure and the payments apart, so a mismatch shows", () => {
    // The lease says 60,000; only 20,000 was ever recorded. Netting these
    // into one number would hide the gap from both parties.
    const s = buildStatement(
      lease({ deposit_amount: 60000 }),
      [
        pay({ period_month: 6, amount: 30000 }),
        pay({ payment_type: "deposit", amount: 20000 }),
      ],
      TODAY,
    );
    expect(s.depositHeld).toBe(60000);
    expect(s.depositPaid).toBe(20000);
  });

  it("still keeps a deposit out of the rent balance", () => {
    const s = buildStatement(
      lease(),
      [
        pay({ period_month: 6, amount: 30000 }),
        pay({ payment_type: "deposit", amount: 60000, period_month: 7 }),
      ],
      TODAY,
    );
    expect(s.lines[1]).toMatchObject({ period: "Jul 2026", paid: 0 });
  });
});
