import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import type { createClient } from "@/lib/supabase/server";
import { addDays, formatCivil, type CivilDate } from "./rent-status";
import type { RentCreditBalance } from "./rent-billing";

type SessionClient = Awaited<ReturnType<typeof createClient>>;
type QueryResult<Row> = { data: Row[] | null; error: unknown };
const batchSize = 40;
const pageSize = 200;
const holdFlags = z.array(
  z.object({ attempt_id: z.string(), is_held: z.boolean() }),
);

async function readCreditRows<Row>(
  ids: readonly string[],
  rowId: (row: Row) => string,
  query: (ids: string[], after: string | null) => PromiseLike<QueryResult<Row>>,
) {
  const rows: Row[] = [];
  for (let offset = 0; offset < ids.length; offset += batchSize) {
    const batch = ids.slice(offset, offset + batchSize);
    let after: string | null = null;
    for (;;) {
      const { data, error } = await query(batch, after);
      if (error || !data) throw new Error("Could not load rent credit");
      if (!data.length) break;
      const last = rowId(data[data.length - 1]);
      if (after !== null && last <= after)
        throw new Error("Incomplete rent credit");
      rows.push(...data);
      after = last;
    }
  }
  return rows;
}

function creditCents(amount: number | string) {
  const cents = Math.round(Number(amount) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0)
    throw new Error("Invalid rent credit amount");
  return cents;
}

/** Reads credit for lease IDs obtained from the signed owner's authorized lease query. */
export async function loadRentCredit(
  supabase: SessionClient,
  landlordId: string,
  leaseIds: readonly string[],
  today: CivilDate,
) {
  const cutoff = `${formatCivil(addDays(today, 1))}T00:00:00+03:00`;
  type LotRow = {
    attempt_id: string;
    lease_id: string;
    currency: string;
    amount: number;
  };
  type ApplicationRow = {
    id: string;
    credit_attempt_id: string;
    target_bill_id: string;
    amount: number;
  };
  const lots = await readCreditRows<LotRow>(
    [...new Set(leaseIds)],
    (row) => row.attempt_id,
    (batch, after) => {
      const query = supabase
        .from("rent_credit_lots")
        .select("attempt_id,lease_id,currency,amount")
        .in("lease_id", batch)
        .lt("available_at", cutoff)
        .order("attempt_id", { ascending: true })
        .limit(pageSize);
      return after ? query.gt("attempt_id", after) : query;
    },
  );
  const byAttempt = new Map(
    lots.map((row) => [
      row.attempt_id,
      { ...row, remaining: creditCents(row.amount) },
    ]),
  );
  const applications = await readCreditRows<ApplicationRow>(
    [...byAttempt.keys()],
    (row) => row.id,
    (batch, after) => {
      const query = supabase
        .from("rent_credit_applications")
        .select("id,credit_attempt_id,target_bill_id,amount")
        .in("credit_attempt_id", batch)
        .lt("applied_at", cutoff)
        .order("id", { ascending: true })
        .limit(pageSize);
      return after ? query.gt("id", after) : query;
    },
  );
  const appliedCents = new Map<string, number>();
  for (const application of applications) {
    const lot = byAttempt.get(application.credit_attempt_id);
    const amount = creditCents(application.amount);
    if (!lot || lot.remaining < amount)
      throw new Error("Incomplete rent credit applications");
    lot.remaining -= amount;
    appliedCents.set(
      application.target_bill_id,
      (appliedCents.get(application.target_bill_id) ?? 0) + amount,
    );
  }
  const openLots = [...byAttempt.values()].filter(
    ({ remaining }) => remaining > 0,
  );
  const flags = new Map<string, boolean>();
  if (openLots.length) {
    const admin = createAdminClient();
    for (let offset = 0; offset < openLots.length; offset += batchSize) {
      const ids = openLots
        .slice(offset, offset + batchSize)
        .map(({ attempt_id }) => attempt_id);
      const { data, error } = await admin.rpc(
        "get_landlord_rent_credit_holds",
        {
          p_actor_id: landlordId,
          p_attempt_ids: ids,
        },
      );
      const parsed = holdFlags.safeParse(data);
      if (error || !parsed.success)
        throw new Error("Could not check rent credit availability");
      for (const flag of parsed.data) flags.set(flag.attempt_id, flag.is_held);
    }
  }
  const balances = new Map<
    string,
    Map<string, { available: number; held: number }>
  >();
  for (const lot of openLots) {
    const isHeld = flags.get(lot.attempt_id);
    if (isHeld === undefined)
      throw new Error("Rent credit availability is incomplete");
    const lease =
      balances.get(lot.lease_id) ??
      new Map<string, { available: number; held: number }>();
    const total = lease.get(lot.currency) ?? { available: 0, held: 0 };
    if (isHeld) total.held += lot.remaining;
    else total.available += lot.remaining;
    lease.set(lot.currency, total);
    balances.set(lot.lease_id, lease);
  }
  return {
    appliedToBill: new Map(
      Array.from(appliedCents, ([id, cents]) => [id, cents / 100]),
    ),
    byLease: new Map(
      Array.from(
        balances,
        ([id, byCurrency]): [string, RentCreditBalance[]] => [
          id,
          Array.from(byCurrency, ([currency, cents]) => ({
            currency,
            available: cents.available / 100,
            held: cents.held / 100,
          })),
        ],
      ),
    ),
  };
}
