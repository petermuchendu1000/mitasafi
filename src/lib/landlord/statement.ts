/**
 * A tenant's rent statement: what was charged, what was paid, what is left.
 *
 * THE RULE THAT MATTERS MOST HERE
 *   A statement is handed to the person being asked to pay. So it must
 *   ACCOUNT FOR EVERY PAYMENT. The arrears report and the collections report
 *   both skip a confirmed rent payment whose period is null, because they
 *   are answering "what is owed this month" and a payment with no month
 *   cannot answer it. Doing the same here would show a tenant a statement
 *   missing money they actually sent — the one error they are certain to
 *   notice, and the one that destroys trust in every other figure on the
 *   page. Those payments get their own section instead, with their total,
 *   and they are named as unallocated rather than quietly dropped.
 *
 * AND THE RULE FROM EVERYWHERE ELSE, WHICH BITES HARDEST HERE
 *   Charges begin at the first month rent was recorded against the lease,
 *   never at the lease start. A tenancy running since February whose
 *   landlord began recording in August owes nothing for February to July on
 *   this statement; it has no records for those months, which is not the
 *   same thing as six months of arrears. Getting this wrong elsewhere
 *   produces a wrong number on a screen. Getting it wrong here produces a
 *   demand for 180,000 shillings, in writing, to a tenant who may well have
 *   paid it in cash.
 *
 * WHAT IS NOT CHARGED
 *   Recurring bills supply exact monthly rent after activation. Water,
 *   service charges, electricity and late fees still appear as separate
 *   payment records and do not enter rent arithmetic.
 *
 *   A deposit is money held and owed back. It is reported, never netted off.
 */

import {
  rentStatusForPeriod,
  leaseCoversPeriod,
  earliestRecordedPeriod,
  beforePeriod,
  periodKey,
  civilFromISO,
  formatCivil,
  recentPeriods,
  type CivilDate,
} from "./rent-status";
import {
  rentBillAmounts,
  type RentBillSnapshot,
  type RentCreditBalance,
} from "./rent-billing";

export interface BillingStatementInput {
  startsOn: string | null;
  bills: readonly RentBillSnapshot[];
  creditBalances?: readonly RentCreditBalance[];
}

export interface StatementLease {
  id: string;
  unit_label: string;
  building_label: string;
  start_date: string;
  end_date: string | null;
  monthly_rent: number;
  rent_due_day: number;
  grace_period_days: number;
  deposit_amount: number;
  /** A terminated legacy lease has no reliable effective end date. */
  billingEndUnknown?: boolean;
}

export interface StatementPayment {
  id: string;
  amount: number;
  payment_type: string;
  status: string | null;
  period_year: number | null;
  period_month: number | null;
  payment_date: string | null;
  payment_method: string | null;
  reference_number: string | null;
  mpesa_receipt?: string | null;
}

export interface StatementLine {
  /** "Nov 2026" */
  period: string;
  /** "2026-11" */
  key: string;
  charged: number;
  paid: number;
  /** Individual balance for issued bills and cumulative for older records. */
  balance: number;
  billId?: string;
  dueOn?: string;
  graceEndsOn?: string;
  currency?: string;
  /** Cash received above this bill’s cash share. The receipt still shows the original amount. */
  credit?: number;
  creditApplied?: number;
}

export interface OtherPayment {
  id: string;
  date: string;
  type: string;
  label: string;
  amount: number;
  reference: string | null;
  method: string | null;
  receipt: string | null;
  paymentReference: string | null;
}

export interface StatementRentPayment extends OtherPayment {
  period: string | null;
  periodKey: string | null;
  currency?: string;
  reason:
    | "unassigned"
    | "outside_lease"
    | "before_window"
    | "future_period"
    | "bill_not_issued"
    | "lease_end_unknown"
    | null;
}

export interface IssuedRentBalance {
  currency: string;
  totalRent: number;
  paid: number;
  remaining: number;
  credit: number;
  creditApplied?: number;
  availableCredit?: number;
  heldCredit?: number;
}

export interface Statement {
  lines: StatementLine[];
  totalCharged: number;
  totalPaid: number;
  /** Positive = owed by the tenant. Negative = in credit. */
  closingBalance: number;
  /**
   * Confirmed RENT with no period recorded. Real money that cannot be
   * placed in a month; shown so the statement adds up for its reader.
   */
  unallocated: StatementRentPayment[];
  unallocatedTotal: number;
  /** Original confirmed payments for rent months shown on the statement. */
  rentPayments: StatementRentPayment[];
  /** Recorded allocations outside the rent totals, with their original month. */
  outsidePeriodPayments: StatementRentPayment[];
  /** Confirmed non-rent, non-deposit payments. Never applied to rent. */
  other: OtherPayment[];
  otherTotal: number;
  /**
   * What the LEASE says is held. Kept apart from the payments below: a
   * statement that lists "Deposit held 140,000" and then a deposit payment
   * of 140,000 reads as 280,000 to the person being handed it.
   */
  depositHeld: number;
  /** The deposit payments actually recorded — the evidence for the figure. */
  depositPayments: OtherPayment[];
  depositPaid: number;
  /** Actual included period, or null when there are no monthly lines. */
  from: string | null;
  to: string;
  billingEndUnknown: boolean;
  /** Payments that are not confirmed, counted but never added anywhere. */
  unconfirmedCount: number;
  billingStartsOn?: string;
  issuedBalances?: IssuedRentBalance[];
  legacyBalance?: number;
}

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

export function monthLabel(p: { year: number; month: number }): string {
  return `${MONTHS[p.month - 1] ?? "?"} ${p.year}`;
}

const TYPE_LABELS: Record<string, string> = {
  rent: "Rent",
  deposit: "Deposit",
  service_charge: "Service charge",
  water: "Water",
  electricity: "Electricity",
  late_fee: "Late fee",
  deposit_refund: "Deposit refund",
  repair_deduction: "Repair deduction",
  other: "Other",
};

function minorUnits(amount: number): number {
  return Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100)) : 0;
}

function asOther(p: StatementPayment): OtherPayment {
  return {
    id: p.id,
    date: p.payment_date ?? "",
    type: p.payment_type,
    label: TYPE_LABELS[p.payment_type] ?? p.payment_type.replace(/_/g, " "),
    amount: minorUnits(p.amount) / 100,
    reference: p.mpesa_receipt ?? p.reference_number ?? null,
    method: p.payment_method,
    receipt: p.mpesa_receipt ?? null,
    paymentReference: p.reference_number,
  };
}

function recordedPeriod({ period_year, period_month }: StatementPayment) {
  if (
    typeof period_year !== "number" ||
    !Number.isInteger(period_year) ||
    period_year < 1000 ||
    period_year > 9999 ||
    typeof period_month !== "number" ||
    !Number.isInteger(period_month) ||
    period_month < 1 ||
    period_month > 12
  ) {
    return null;
  }
  return { year: period_year, month: period_month };
}

export function buildStatement(
  lease: StatementLease,
  payments: StatementPayment[],
  today: CivilDate,
  /** Number of months included in totals. Older confirmations remain visible. */
  maxMonths = 36,
  billing?: BillingStatementInput,
): Statement {
  const current = { year: today.year, month: today.month };
  const day = formatCivil(today);
  const cuts = billing?.startsOn ? civilFromISO(billing.startsOn) : null;
  const billsByPeriod = new Map<
    string,
    { period: CivilDate; bill: RentBillSnapshot }
  >();
  const orderedBills = [...(billing?.bills ?? [])].sort((a, b) =>
    a.periodStart.localeCompare(b.periodStart),
  );
  for (const bill of orderedBills) {
    const period = civilFromISO(bill.periodStart);
    if (period && !beforePeriod(current, period))
      billsByPeriod.set(periodKey(period), { period, bill });
  }
  const cutover = cuts ?? billsByPeriod.values().next().value?.period ?? null;
  const confirmed = payments.filter((p) => p.status === "confirmed");
  const unconfirmedCount = payments.length - confirmed.length;
  const periods = recentPeriods(current, Math.max(1, maxMonths));
  const windowStart = periods[0] ?? current;

  // Use integer minor units so fractional payments do not leave a false balance.
  const paidByPeriod = new Map<string, number>();
  const paidByBill = new Map<string, number>();
  const rentPayments: StatementRentPayment[] = [];
  const outsidePeriodPayments: StatementRentPayment[] = [];
  const unallocated: StatementRentPayment[] = [];
  const other: OtherPayment[] = [];
  const depositPayments: OtherPayment[] = [];

  for (const p of confirmed) {
    // A deposit is neither rent nor a charge, and it must appear exactly
    // ONCE on the statement, beneath the figure it evidences.
    if (p.payment_type === "deposit") {
      depositPayments.push(asOther(p));
      continue;
    }
    if (p.payment_type !== "rent") {
      other.push(asOther(p));
      continue;
    }
    const period = recordedPeriod(p);
    if (!period) {
      unallocated.push({
        ...asOther(p),
        period: null,
        periodKey: null,
        reason: "unassigned",
      });
      continue;
    }

    const key = periodKey(period);
    const issued = billsByPeriod.get(key);
    const rentPayment = {
      ...asOther(p),
      period: monthLabel(period),
      periodKey: key,
      ...(issued && { currency: issued.bill.currency }),
    };
    if (beforePeriod(current, period)) {
      outsidePeriodPayments.push({ ...rentPayment, reason: "future_period" });
      continue;
    }
    if (issued) {
      if (!p.payment_date || p.payment_date > day) {
        outsidePeriodPayments.push({ ...rentPayment, reason: "future_period" });
      } else {
        paidByBill.set(key, (paidByBill.get(key) ?? 0) + minorUnits(p.amount));
        rentPayments.push({ ...rentPayment, reason: null });
      }
      continue;
    }
    if (cutover && !beforePeriod(period, cutover)) {
      outsidePeriodPayments.push({ ...rentPayment, reason: "bill_not_issued" });
      continue;
    }
    if (lease.billingEndUnknown) {
      outsidePeriodPayments.push({
        ...rentPayment,
        reason: "lease_end_unknown",
      });
      continue;
    }
    if (!leaseCoversPeriod(lease, period)) {
      outsidePeriodPayments.push({ ...rentPayment, reason: "outside_lease" });
      continue;
    }
    const paid = minorUnits(p.amount);
    paidByPeriod.set(key, (paidByPeriod.get(key) ?? 0) + paid);
    if (beforePeriod(period, windowStart)) {
      outsidePeriodPayments.push({ ...rentPayment, reason: "before_window" });
    } else {
      rentPayments.push({ ...rentPayment, reason: null });
    }
  }

  const ledgerStart = earliestRecordedPeriod(paidByPeriod);

  const lines: StatementLine[] = [];
  let totalCharged = 0;
  let totalPaid = 0;
  let running = 0;

  if (ledgerStart) {
    for (const p of periods) {
      if (cutover && !beforePeriod(p, cutover)) continue;
      if (beforePeriod(p, ledgerStart)) continue;
      if (!leaseCoversPeriod(lease, p)) continue;

      const paid = paidByPeriod.get(periodKey(p)) ?? 0;
      // rentStatusForPeriod is what every other screen uses to decide what a
      // month costs, including the mid-month move-in rule. Recomputing it
      // here by hand is how a statement starts disagreeing with the arrears
      // report about the same lease.
      const s = rentStatusForPeriod({
        monthlyRent: lease.monthly_rent,
        rentDueDay: lease.rent_due_day,
        gracePeriodDays: lease.grace_period_days,
        amountPaid: paid / 100,
        period: p,
        today,
        leaseStart: civilFromISO(lease.start_date),
      });

      const charged = minorUnits(s.due);
      totalCharged += charged;
      totalPaid += paid;
      running += charged - paid;
      lines.push({
        period: monthLabel(p),
        key: periodKey(p),
        charged: charged / 100,
        paid: paid / 100,
        balance: running / 100,
      });
    }
  }

  const totalsByCurrency = new Map<string, IssuedRentBalance>();
  for (const [key, { period, bill }] of billsByPeriod) {
    const charged = minorUnits(bill.amount);
    const cash = bill.cashPaid ?? (paidByBill.get(key) ?? 0) / 100;
    const amounts = rentBillAmounts(bill.amount, cash, bill.creditApplied);
    lines.push({
      period: monthLabel(period),
      key,
      charged: charged / 100,
      paid: amounts.paidTowardRent,
      balance: amounts.remaining,
      credit: amounts.overpayment,
      ...(bill.creditApplied !== undefined && {
        creditApplied: amounts.creditApplied,
      }),
      billId: bill.id,
      dueOn: bill.dueOn,
      graceEndsOn: bill.graceEndsOn,
      currency: bill.currency,
    });
    const totals = totalsByCurrency.get(bill.currency) ?? {
      currency: bill.currency,
      totalRent: 0,
      paid: 0,
      remaining: 0,
      credit: 0,
    };
    totals.totalRent += charged;
    totals.paid += minorUnits(amounts.paidTowardRent);
    totals.remaining += minorUnits(amounts.remaining);
    totals.credit += minorUnits(amounts.overpayment);
    if (bill.creditApplied !== undefined)
      totals.creditApplied =
        (totals.creditApplied ?? 0) + minorUnits(amounts.creditApplied);
    totalsByCurrency.set(bill.currency, totals);
  }
  for (const credit of billing?.creditBalances ?? []) {
    const totals = totalsByCurrency.get(credit.currency) ?? {
      currency: credit.currency,
      totalRent: 0,
      paid: 0,
      remaining: 0,
      credit: 0,
    };
    totals.availableCredit =
      (totals.availableCredit ?? 0) + minorUnits(credit.available);
    totals.heldCredit = (totals.heldCredit ?? 0) + minorUnits(credit.held ?? 0);
    totalsByCurrency.set(credit.currency, totals);
  }

  const issuedBalances = [...totalsByCurrency.values()].map((totals) => ({
    currency: totals.currency,
    totalRent: totals.totalRent / 100,
    paid: totals.paid / 100,
    remaining: totals.remaining / 100,
    credit: totals.credit / 100,
    ...(totals.creditApplied !== undefined && {
      creditApplied: totals.creditApplied / 100,
    }),
    ...(totals.availableCredit !== undefined && {
      availableCredit: totals.availableCredit / 100,
    }),
    ...(totals.heldCredit !== undefined && {
      heldCredit: totals.heldCredit / 100,
    }),
  }));

  return {
    lines,
    totalCharged: totalCharged / 100,
    totalPaid: totalPaid / 100,
    closingBalance: running / 100,
    unallocated,
    unallocatedTotal:
      unallocated.reduce((n, p) => n + minorUnits(p.amount), 0) / 100,
    rentPayments,
    outsidePeriodPayments,
    other,
    otherTotal: other.reduce((n, p) => n + minorUnits(p.amount), 0) / 100,
    depositHeld: minorUnits(lease.deposit_amount) / 100,
    depositPayments,
    depositPaid:
      depositPayments.reduce((n, p) => n + minorUnits(p.amount), 0) / 100,
    from: lines.length > 0 ? lines[0].period : null,
    to: lines.at(-1)?.period ?? monthLabel(current),
    billingEndUnknown: Boolean(lease.billingEndUnknown),
    unconfirmedCount,
    ...(cuts && { billingStartsOn: formatCivil(cuts) }),
    ...(billing && { issuedBalances, legacyBalance: running / 100 }),
  };
}
