import "server-only";

import {
  addDays,
  civilFromISO,
  formatCivil,
  leaseCoversPeriod,
  nairobiToday,
  periodKey,
  recentPeriods,
  rentStatusForPeriod,
  type CivilDate,
} from "@/lib/landlord/rent-status";
import { monthLabel } from "@/lib/landlord/statement";
import { rentBillAmounts, rentBillSnapshot } from "@/lib/landlord/rent-billing";
import { loadRentCredit } from "@/lib/landlord/rent-credit-data";
import type { createClient } from "@/lib/supabase/server";
import type {
  RentDeposit,
  RentMonth,
  RentOverview,
  RentRowStatus,
} from "./rent-overview";

type SessionClient = Awaited<ReturnType<typeof createClient>>;
type QueryResult<Row> = { data: Row[] | null; error: unknown };
type Month = Pick<CivilDate, "year" | "month">;

const pageSize = 200;
const batchSize = 40;
const signedStatuses = ["active", "expired", "terminated", "renewed"];
const leaseColumns =
  "id, unit_id, tenant_id, status, start_date, end_date, terminated_at, monthly_rent, rent_due_day, grace_period_days, deposit_amount, deposit_status, deposit_refunded, deposit_deducted, rent_billing_active_from";
const rowPriority: Record<RentRowStatus, number> = {
  late: 0,
  due: 1,
  partial: 2,
  upcoming: 3,
  paid: 4,
};

class IncompleteRentOverview extends Error {
  constructor(source: string) {
    super(`Could not read all rent overview ${source}.`);
  }
}

async function loadRows<Row extends { id: string }>(
  source: string,
  query: (after: string | null) => PromiseLike<QueryResult<Row>>,
) {
  const rows: Row[] = [];
  let after: string | null = null;
  // A configured REST cap can return fewer than pageSize rows. Only an empty
  // page proves this authorized result is complete.
  for (;;) {
    const { data, error } = await query(after);
    if (error || !data) throw new IncompleteRentOverview(source);
    if (data.length === 0) return rows;
    const last = data[data.length - 1].id;
    if (after !== null && last <= after)
      throw new IncompleteRentOverview(source);
    rows.push(...data);
    after = last;
  }
}

async function loadBatches<Key, Row>(
  keys: Key[],
  query: (ids: Key[]) => Promise<Row[]>,
) {
  const rows: Row[] = [];
  for (let i = 0; i < keys.length; i += batchSize) {
    for (const row of await query(keys.slice(i, i + batchSize))) rows.push(row);
  }
  return rows;
}

function effectiveEnd(end: string | null, terminated: string | null) {
  if (!terminated) return end;
  const time = new Date(terminated);
  if (!Number.isFinite(time.valueOf())) return end;
  const actualEnd = formatCivil(nairobiToday(time));
  return end && end < actualEnd ? end : actualEnd;
}

function cents(value: number | string | null) {
  const amount = Number(value);
  return Number.isFinite(amount) ? Math.max(0, Math.round(amount * 100)) : 0;
}

function currencyCode(value: string | null) {
  const code = value?.trim().toUpperCase();
  return code && /^[A-Z]{3}$/.test(code) ? code : null;
}

function monthFilter(periods: Month[]) {
  const monthsByYear = new Map<number, number[]>();
  for (const { year, month } of periods) {
    const months = monthsByYear.get(year);
    if (months) months.push(month);
    else monthsByYear.set(year, [month]);
  }
  return Array.from(
    monthsByYear,
    ([year, months]) =>
      `and(period_year.eq.${year},period_month.in.(${months.join(",")}))`,
  ).join(",");
}

function periodStart(period: Month) {
  return formatCivil({ ...period, day: 1 });
}

export async function loadRentOverview(
  supabase: SessionClient,
  landlordId: string,
  today: CivilDate,
): Promise<RentOverview> {
  const asOf = formatCivil(today);
  const current = { year: today.year, month: today.month };
  const periods = recentPeriods(current, 6);
  const currentKey = periodKey(current);
  const firstOfNextMonth =
    today.month === 12
      ? { year: today.year + 1, month: 1, day: 1 }
      : { year: today.year, month: today.month + 1, day: 1 };
  const endOfMonth = formatCivil(addDays(firstOfNextMonth, -1));
  const [scheduledLeases, properties, enrollment] = await Promise.all([
    loadRows("leases", (after) => {
      const query = supabase
        .from("leases")
        .select(leaseColumns)
        .eq("landlord_id", landlordId)
        .in("status", signedStatuses)
        .lte("start_date", endOfMonth)
        .order("id", { ascending: true })
        .limit(pageSize);
      return after ? query.gt("id", after) : query;
    }),
    loadRows("properties", (after) => {
      const query = supabase
        .from("buildings")
        .select("id, name")
        .eq("landlord_id", landlordId)
        .order("id", { ascending: true })
        .limit(pageSize);
      return after ? query.gt("id", after) : query;
    }),
    supabase
      .from("landlord_rent_billing")
      .select("starts_on, activated_at")
      .eq("landlord_id", landlordId)
      .maybeSingle(),
  ]);
  if (enrollment.error) throw new IncompleteRentOverview("billing settings");
  const billingStartsOn = enrollment.data?.starts_on ?? null;
  const activeBilling = billingStartsOn && billingStartsOn <= asOf;
  const activationDay =
    activeBilling && enrollment.data
      ? formatCivil(nairobiToday(new Date(enrollment.data.activated_at)))
      : null;
  const currentStart = periodStart(current);
  const billRows = activeBilling
    ? await loadRows("rent bills", (after) => {
        const query = supabase
          .from("rent_bills")
          .select(
            "id, lease_id, tenant_id, unit_id, period_start, amount, currency, due_on, grace_ends_on",
          )
          .eq("landlord_id", landlordId)
          .gte("period_start", periodStart(periods[0]))
          .lte("period_start", currentStart)
          .order("id", { ascending: true })
          .limit(pageSize);
        return after ? query.gt("id", after) : query;
      })
    : [];
  const scheduledIds = new Set(scheduledLeases.map(({ id }) => id));
  const snapshotLeaseIds = [
    ...new Set(billRows.map(({ lease_id }) => lease_id)),
  ].filter((id) => !scheduledIds.has(id));
  const historicalLeases = await loadBatches(snapshotLeaseIds, (ids) =>
    loadRows("leases with rent bills", (after) => {
      const query = supabase
        .from("leases")
        .select(leaseColumns)
        .eq("landlord_id", landlordId)
        .in("id", ids)
        .order("id", { ascending: true })
        .limit(pageSize);
      return after ? query.gt("id", after) : query;
    }),
  );
  if (historicalLeases.length !== snapshotLeaseIds.length)
    throw new IncompleteRentOverview("leases with rent bills");
  const leaseRows = [...scheduledLeases, ...historicalLeases];
  const billsByLease = new Map<
    string,
    Map<string, (typeof billRows)[number]>
  >();
  const billedTenancies = new Set<string>();
  for (const row of billRows) {
    const bills = billsByLease.get(row.lease_id) ?? new Map();
    bills.set(row.period_start, row);
    billsByLease.set(row.lease_id, bills);
    if (row.period_start === currentStart)
      billedTenancies.add(`${row.unit_id}:${row.tenant_id}`);
  }

  const leases = leaseRows
    .map((lease) => {
      const end =
        lease.status === "terminated"
          ? effectiveEnd(lease.end_date, lease.terminated_at)
          : lease.end_date;
      const term = { start_date: lease.start_date, end_date: end };
      // Without a known end date a closed lease cannot establish monthly rent.
      const issued = billsByLease.get(lease.id);
      const validTerm =
        (!end || end >= lease.start_date) && (lease.status === "active" || end);
      const covered = periods.filter((period) => {
        const start = periodStart(period);
        if (billingStartsOn && start >= billingStartsOn)
          return issued?.has(start) ?? false;
        return validTerm && leaseCoversPeriod(term, period);
      });
      const deposit =
        lease.start_date <= asOf &&
        (lease.deposit_status === "held" ||
          lease.deposit_status === "partially_refunded")
          ? Math.max(
              0,
              cents(lease.deposit_amount) -
                cents(lease.deposit_refunded) -
                cents(lease.deposit_deducted),
            )
          : 0;
      return { ...lease, end, covered, deposit };
    })
    .filter((lease) => lease.covered.length > 0 || lease.deposit > 0);

  const report: RentOverview = {
    periodLabel: monthLabel(current),
    asOf,
    billingStartsOn,
    unissuedCurrentBills:
      activationDay && billingStartsOn
        ? scheduledLeases.filter((lease) => {
            const earliestBill = [
              lease.start_date,
              lease.rent_billing_active_from ?? lease.start_date,
              billingStartsOn,
              activationDay,
            ].reduce((latest, date) => (date > latest ? date : latest));
            return (
              lease.status === "active" &&
              earliestBill <= asOf &&
              cents(lease.monthly_rent) > 0 &&
              (!lease.end_date || lease.end_date >= earliestBill) &&
              leaseCoversPeriod(lease, current) &&
              !billedTenancies.has(`${lease.unit_id}:${lease.tenant_id}`)
            );
          }).length
        : 0,
    rows: [],
    history: [],
    properties: properties.sort(
      (a, b) =>
        a.name.localeCompare(b.name, "en-KE") || a.id.localeCompare(b.id),
    ),
    deposits: [],
  };
  if (leases.length === 0) return report;

  const leaseIds = leases
    .filter(({ covered }) => covered.length > 0)
    .map(({ id }) => id);
  const unitIds = [
    ...new Set([...leases, ...billRows].map(({ unit_id }) => unit_id)),
  ];
  const currentLeases = leases.filter(({ covered }) =>
    covered.some((period) => periodKey(period) === currentKey),
  );
  const tenantIds = [
    ...new Set(
      currentLeases.map(
        (lease) =>
          billsByLease.get(lease.id)?.get(currentStart)?.tenant_id ??
          lease.tenant_id,
      ),
    ),
  ];
  const allocationFilter = monthFilter(periods);
  const [units, tenants, payments, credit] = await Promise.all([
    loadBatches(unitIds, (ids) =>
      loadRows("units", (after) => {
        const query = supabase
          .from("units")
          .select("id, unit_number, building_id, currency")
          .eq("landlord_id", landlordId)
          .in("id", ids)
          .order("id", { ascending: true })
          .limit(pageSize);
        return after ? query.gt("id", after) : query;
      }),
    ),
    loadBatches(tenantIds, (ids) =>
      loadRows("tenants", (after) => {
        const query = supabase
          .from("tenants")
          .select("id, full_name, phone")
          .eq("created_by", landlordId)
          .in("id", ids)
          .order("id", { ascending: true })
          .limit(pageSize);
        return after ? query.gt("id", after) : query;
      }),
    ),
    loadBatches(leaseIds, (ids) =>
      loadRows("payments", (after) => {
        const query = supabase
          .from("payments")
          .select("id, lease_id, amount, period_year, period_month")
          .in("lease_id", ids)
          .eq("status", "confirmed")
          .eq("payment_type", "rent")
          .lte("payment_date", asOf)
          .or(allocationFilter)
          .order("id", { ascending: true })
          .limit(pageSize);
        return after ? query.gt("id", after) : query;
      }),
    ),
    activeBilling && billRows.length
      ? loadRentCredit(
          supabase,
          landlordId,
          billRows.map(({ lease_id }) => lease_id),
          today,
        )
      : null,
  ]);

  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  const tenantById = new Map(tenants.map((tenant) => [tenant.id, tenant]));
  const buildingById = new Map(
    properties.map((building) => [building.id, building]),
  );
  const paidByLeaseMonth = new Map<string, number>();
  for (const payment of payments) {
    if (payment.period_year === null || payment.period_month === null) continue;
    const key = `${payment.lease_id}:${periodKey({ year: payment.period_year, month: payment.period_month })}`;
    paidByLeaseMonth.set(
      key,
      (paidByLeaseMonth.get(key) ?? 0) + cents(payment.amount),
    );
  }

  const history = new Map<string, RentMonth[]>();
  const deposits = new Map<string, RentDeposit>();
  for (const lease of leases) {
    const unit = unitById.get(lease.unit_id);
    if (!unit) throw new IncompleteRentOverview("units");
    const buildingId = unit.building_id;
    const building = buildingId ? buildingById.get(buildingId) : null;
    if (buildingId && !building) throw new IncompleteRentOverview("properties");
    const unitCurrency = currencyCode(unit.currency);
    const depositGroup = `${buildingId ?? "standalone"}:${unitCurrency}`;
    if (lease.deposit > 0 && unitCurrency) {
      const total = deposits.get(depositGroup) ?? {
        buildingId,
        currency: unitCurrency,
        amount: 0,
      };
      total.amount += lease.deposit;
      deposits.set(depositGroup, total);
    }

    for (const period of lease.covered) {
      const key = periodKey(period);
      const snapshot = billsByLease.get(lease.id)?.get(periodStart(period));
      const bill = snapshot && rentBillSnapshot(snapshot);
      const billedUnit = snapshot ? unitById.get(snapshot.unit_id) : unit;
      if (!billedUnit)
        throw new IncompleteRentOverview("units with rent bills");
      const buildingId = billedUnit.building_id;
      const building = buildingId ? buildingById.get(buildingId) : null;
      if (buildingId && !building)
        throw new IncompleteRentOverview("properties with rent bills");
      const currency = bill?.currency ?? unitCurrency;
      const creditBalance =
        bill &&
        credit?.byLease
          .get(lease.id)
          ?.find((item) => item.currency === currency);
      const due = cents(bill?.amount ?? lease.monthly_rent);
      const paid = paidByLeaseMonth.get(`${lease.id}:${key}`) ?? 0;
      const creditApplied = bill
        ? (credit?.appliedToBill.get(bill.id) ?? 0)
        : 0;
      const amounts = rentBillAmounts(due / 100, paid / 100, creditApplied);
      const funded =
        cents(amounts.paidTowardRent) + cents(amounts.creditApplied);
      if (due === 0 && paid === 0) continue;
      if (currency) {
        const group = `${buildingId ?? "standalone"}:${currency}`;
        const months =
          history.get(group) ??
          periods.map((p) => ({
            key: `${p.year}-${String(p.month).padStart(2, "0")}`,
            label: monthLabel(p),
            buildingId,
            currency,
            expected: 0,
            collected: 0,
          }));
        history.set(group, months);
        const month = months[periods.indexOf(period)];
        month.expected += due;
        month.collected += funded;
      }
      if (key !== currentKey) continue;

      const rent = rentStatusForPeriod({
        monthlyRent: due,
        rentDueDay: bill
          ? Number(bill.dueOn.slice(-2))
          : (lease.rent_due_day ?? 5),
        gracePeriodDays: lease.grace_period_days ?? 0,
        amountPaid: funded,
        period,
        today,
        leaseStart: civilFromISO(lease.start_date),
      });
      const dueDate = bill?.dueOn ?? formatCivil(rent.dueDate);
      const graceEndsOn = bill?.graceEndsOn ?? formatCivil(rent.graceEndsOn);
      const daysLate =
        rent.balance === 0 || graceEndsOn >= asOf
          ? 0
          : Math.round(
              (Date.parse(asOf) - Date.parse(graceEndsOn)) / 86_400_000,
            );
      const status =
        rent.balance === 0
          ? "paid"
          : daysLate > 0
            ? "late"
            : dueDate > asOf
              ? "upcoming"
              : funded > 0
                ? "partial"
                : "due";
      const tenant = tenantById.get(snapshot?.tenant_id ?? lease.tenant_id);
      report.rows.push({
        leaseId: lease.id,
        ...(bill && { billId: bill.id }),
        unitId: billedUnit.id,
        unitNumber: billedUnit.unit_number,
        buildingId,
        buildingName: building?.name ?? null,
        tenantId: tenant?.id ?? null,
        tenantName: tenant?.full_name ?? "Tenant unavailable",
        tenantPhone: tenant?.phone ?? null,
        currency,
        due: due / 100,
        paid: paid / 100,
        ...(bill && {
          creditApplied: amounts.creditApplied,
          availableCredit: creditBalance?.available ?? 0,
          heldCredit: creditBalance?.held ?? 0,
        }),
        balance: rent.balance / 100,
        status,
        daysLate,
        dueDate,
        graceEndsOn,
        leaseEnded:
          lease.status === "terminated" ||
          lease.status === "expired" ||
          lease.status === "renewed" ||
          Boolean(lease.end && lease.end < asOf),
      });
    }
  }

  // Currency groups are independent and a payment can only cover its own lease.
  report.rows.sort(
    (a, b) =>
      rowPriority[a.status] - rowPriority[b.status] ||
      b.daysLate - a.daysLate ||
      a.dueDate.localeCompare(b.dueDate) ||
      a.leaseId.localeCompare(b.leaseId),
  );
  report.history = Array.from(history.values())
    .flat()
    .map((m) => ({
      ...m,
      expected: m.expected / 100,
      collected: m.collected / 100,
    }));
  report.deposits = Array.from(deposits.values(), (d) => ({
    ...d,
    amount: d.amount / 100,
  }));
  return report;
}
