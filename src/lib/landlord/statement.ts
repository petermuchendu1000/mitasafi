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
 *   Water, service charge, electricity and late fees are recorded as
 *   PAYMENTS in this system and never as charges — there is no invoice
 *   table. Applying them against rent would make the rent balance wrong in
 *   the tenant's favour and the statement wrong in both directions, so they
 *   are listed as received and kept out of the rent arithmetic entirely.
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
  recentPeriods,
  type CivilDate,
} from "./rent-status";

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
  /** Cumulative, after this month. Negative means the tenant is in credit. */
  balance: number;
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
  reason:
    | "unassigned"
    | "outside_lease"
    | "before_window"
    | "future_period"
    | "lease_end_unknown"
    | null;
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
  /** Individual confirmations already included in the monthly paid totals. */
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
): Statement {
  const confirmed = payments.filter((p) => p.status === "confirmed");
  const unconfirmedCount = payments.length - confirmed.length;
  const current = { year: today.year, month: today.month };
  const periods = recentPeriods(current, Math.max(1, maxMonths));
  const windowStart = periods[0] ?? current;

  // Use integer minor units so fractional payments do not leave a false balance.
  const paidByPeriod = new Map<string, number>();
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
    const rentPayment = {
      ...asOther(p),
      period: monthLabel(period),
      periodKey: key,
    };
    if (beforePeriod(current, period)) {
      outsidePeriodPayments.push({ ...rentPayment, reason: "future_period" });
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
  };
}
