import "server-only";

import {
  formatCivil,
  nairobiToday,
  type CivilDate,
} from "@/lib/landlord/rent-status";
import {
  buildStatement,
  type StatementLease,
  type StatementPayment,
} from "@/lib/landlord/statement";
import type { createClient } from "@/lib/supabase/server";
import { loadRentCredit } from "@/lib/landlord/rent-credit-data";
import {
  rentBillSnapshot,
  type RentBillSnapshot,
} from "@/lib/landlord/rent-billing";
import type { StatementEntry } from "./statement-document";

type StatementClient = Awaited<ReturnType<typeof createClient>>;
type BatchResult<Row> = {
  data: Row[] | null;
  error: unknown;
};

class IncompleteStatement extends Error {
  constructor(source: string) {
    super(`Could not read all statement ${source}.`);
  }
}

const pageSize = 200;
const idBatchSize = 40;
const endedStatuses = new Set(["expired", "renewed", "terminated"]);

function batches<T>(values: T[]) {
  const result: T[][] = [];
  for (let start = 0; start < values.length; start += idBatchSize)
    result.push(values.slice(start, start + idBatchSize));
  return result;
}

async function loadRows<Row extends { id: string }>(
  source: string,
  query: (after: string | null) => PromiseLike<BatchResult<Row>>,
) {
  const rows: Row[] = [];
  let after: string | null = null;

  // A short page may reflect the REST row cap. Read until the cursor is exhausted.
  for (;;) {
    const { data, error } = await query(after);
    if (error || !data) throw new IncompleteStatement(source);
    if (data.length === 0) return rows;

    const lastId = data[data.length - 1].id;
    if (after !== null && lastId <= after)
      throw new IncompleteStatement(source);
    rows.push(...data);
    after = lastId;
  }
}

function normalizeCurrency(value: string | null) {
  const code = value?.trim().toUpperCase();
  return code && /^[A-Z]{3}$/.test(code) ? code : null;
}

function effectiveEnd(
  status: string,
  agreedEndDate: string | null,
  termination: string | null,
) {
  if (status !== "terminated" || !termination) return agreedEndDate;
  const instant = new Date(termination);
  if (!Number.isFinite(instant.getTime())) return agreedEndDate;
  const actualEnd = formatCivil(nairobiToday(instant));
  return agreedEndDate && agreedEndDate < actualEnd ? agreedEndDate : actualEnd;
}

export async function loadLeaseStatements(
  supabase: StatementClient,
  tenantId: string,
  landlordId: string,
  today: CivilDate,
): Promise<StatementEntry[]> {
  const [leases, billing] = await Promise.all([
    loadRows("leases", (after) => {
      const query = supabase
        .from("leases")
        // prettier-ignore
        .select(
          "id, unit_id, start_date, end_date, terminated_at, monthly_rent, rent_due_day, grace_period_days, deposit_amount, deposit_status, deposit_refunded, status",
        )
        .eq("tenant_id", tenantId)
        .eq("landlord_id", landlordId)
        .order("id", { ascending: true })
        .limit(pageSize);
      return after ? query.gt("id", after) : query;
    }),
    supabase
      .from("landlord_rent_billing")
      .select("starts_on")
      .eq("landlord_id", landlordId)
      .maybeSingle(),
  ]);
  if (billing.error) throw new IncompleteStatement("billing settings");
  if (leases.length === 0) return [];

  const unitIds = [...new Set(leases.map((lease) => lease.unit_id))];
  const [paymentGroups, unitGroups, billGroups, credit] = await Promise.all([
    Promise.all(
      batches(leases.map((lease) => lease.id)).map((ids) =>
        loadRows("payments", (after) => {
          const query = supabase
            .from("payments")
            // prettier-ignore
            .select(
              "id, lease_id, amount, payment_type, status, period_year, period_month, payment_date, payment_method, reference_number, mpesa_receipt",
            )
            .in("lease_id", ids)
            .order("id", { ascending: true })
            .limit(pageSize);
          return after ? query.gt("id", after) : query;
        }),
      ),
    ),
    Promise.all(
      batches(unitIds).map((ids) =>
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
    ),
    billing.data
      ? Promise.all(
          batches(leases.map(({ id }) => id)).map((ids) =>
            loadRows("rent bills", (after) => {
              const query = supabase
                .from("rent_bills")
                .select(
                  "id, lease_id, period_start, amount, currency, due_on, grace_ends_on",
                )
                .eq("landlord_id", landlordId)
                .eq("tenant_id", tenantId)
                .in("lease_id", ids)
                .order("id", { ascending: true })
                .limit(pageSize);
              return after ? query.gt("id", after) : query;
            }),
          ),
        )
      : [],
    billing.data
      ? loadRentCredit(
          supabase,
          landlordId,
          leases.map(({ id }) => id),
          today,
        )
      : null,
  ]);

  const units = unitGroups.flat();
  const unitById = new Map(units.map((unit) => [unit.id, unit]));
  if (unitIds.some((id) => !unitById.has(id)))
    throw new IncompleteStatement("units");
  const buildingIds = [
    ...new Set(
      units.flatMap((unit) => (unit.building_id ? [unit.building_id] : [])),
    ),
  ];
  const buildingGroups = await Promise.all(
    batches(buildingIds).map((ids) =>
      loadRows("buildings", (after) => {
        const query = supabase
          .from("buildings")
          .select("id, name")
          .eq("landlord_id", landlordId)
          .in("id", ids)
          .order("id", { ascending: true })
          .limit(pageSize);
        return after ? query.gt("id", after) : query;
      }),
    ),
  );
  const buildingById = new Map(
    buildingGroups.flat().map((building) => [building.id, building]),
  );
  if (buildingIds.some((id) => !buildingById.has(id)))
    throw new IncompleteStatement("buildings");

  const byLease = new Map<string, StatementPayment[]>();
  for (const { lease_id, ...payment } of paymentGroups.flat()) {
    const recorded = byLease.get(lease_id);
    if (recorded) recorded.push(payment);
    else byLease.set(lease_id, [payment]);
  }

  const billsByLease = new Map<string, RentBillSnapshot[]>();
  for (const row of billGroups.flat()) {
    const recorded = billsByLease.get(row.lease_id) ?? [];
    recorded.push({
      ...rentBillSnapshot(row),
      creditApplied: credit?.appliedToBill.get(row.id) ?? 0,
    });
    billsByLease.set(row.lease_id, recorded);
  }

  const day = formatCivil(today);
  const entries = leases.map<StatementEntry>((row) => {
    const unit = unitById.get(row.unit_id)!;
    const recordedStatus = row.status ?? "draft";
    const end = effectiveEnd(recordedStatus, row.end_date, row.terminated_at);
    const status =
      recordedStatus === "active" && end && end < day
        ? "expired"
        : recordedStatus;
    const lease: StatementLease = {
      id: row.id,
      unit_label: unit.unit_number,
      building_label: unit.building_id
        ? buildingById.get(unit.building_id)!.name
        : "",
      start_date: row.start_date,
      end_date: end,
      billingEndUnknown: end === null && endedStatuses.has(status),
      monthly_rent: row.monthly_rent,
      rent_due_day: row.rent_due_day ?? 5,
      grace_period_days: row.grace_period_days ?? 0,
      deposit_amount: row.deposit_amount ?? 0,
    };
    const payments = byLease.get(lease.id) ?? [];
    payments.sort(
      (a, b) =>
        (b.payment_date ?? "").localeCompare(a.payment_date ?? "") ||
        b.id.localeCompare(a.id),
    );
    return {
      lease,
      status,
      currency: normalizeCurrency(unit.currency),
      depositStatus: row.deposit_status,
      depositRefunded: row.deposit_refunded,
      agreedEndDate: row.end_date !== end ? row.end_date : undefined,
      statement: buildStatement(
        lease,
        payments,
        today,
        36,
        billing.data
          ? {
              startsOn: billing.data.starts_on,
              bills: billsByLease.get(lease.id) ?? [],
              creditBalances: credit?.byLease.get(lease.id),
            }
          : undefined,
      ),
    };
  });

  const isCurrent = (entry: StatementEntry) =>
    entry.status === "active" && entry.lease.start_date <= day;
  return entries.sort(
    (a, b) =>
      Number(isCurrent(b)) - Number(isCurrent(a)) ||
      b.lease.start_date.localeCompare(a.lease.start_date) ||
      a.lease.id.localeCompare(b.lease.id),
  );
}
