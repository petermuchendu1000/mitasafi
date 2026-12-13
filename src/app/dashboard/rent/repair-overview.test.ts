import type { createClient } from "@/lib/supabase/server";
import type { Database } from "@/types/database";
import { readTenantRepairOverview } from "./repair-overview";

type RequestRow = Database["public"]["Tables"]["maintenance_requests"]["Row"];
type Row = Partial<Omit<RequestRow, "visit_version" | "completion_version">> & {
  visit_version?: string | null;
  completion_version?: string | null;
};
type Column = keyof Row;

const lease = {
  id: "11111111-1111-1111-1111-111111111111",
  tenant_id: "tenant",
  unit_id: "unit",
  landlord_id: "landlord",
  start_date: "2026-01-01",
};
const day = "2026-12-13";
const base = { lease, day, leaseEnd: "2026-12-31", canRespond: true };

function repair(id: string, patch: Row = {}): Row {
  return {
    id,
    lease_id: lease.id,
    tenant_id: lease.tenant_id,
    unit_id: lease.unit_id,
    landlord_id: lease.landlord_id,
    status: "open",
    title: `Title ${id}`,
    description: `Details ${id}`,
    visit_version: "visit-version",
    visit_response: null,
    completion_version: "completion-version",
    completion_response: null,
    reported_at: "2026-09-01T12:00:00Z",
    ...patch,
  };
}

function client(records: Row[]) {
  function query() {
    const filters: Array<(row: Row) => boolean> = [];
    const sorts: Array<{ key: Column; ascending: boolean }> = [];
    let start = 0;
    let end: number | undefined;
    const compareValue = (key: Column, value: unknown) =>
      key === "completed_at" ? Date.parse(String(value)) : String(value);
    const data = () =>
      records
        .filter((row) => filters.every((filter) => filter(row)))
        .sort((a, b) => {
          for (const { key, ascending } of sorts) {
            const first = compareValue(key, a[key]);
            const second = compareValue(key, b[key]);
            if (first !== second)
              return (first < second ? -1 : 1) * (ascending ? 1 : -1);
          }
          return 0;
        })
        .slice(start, end);
    const chain = {
      select: () => chain,
      eq: (key: Column, value: unknown) => {
        filters.push((row) => row[key] === value);
        return chain;
      },
      or: (condition: string) => {
        if (condition === `lease_id.eq.${lease.id},lease_id.is.null`) {
          filters.push(
            (row) => row.lease_id === lease.id || row.lease_id === null,
          );
        } else if (
          condition ===
          "status.in.(open,acknowledged,assigned,in_progress),status.is.null"
        ) {
          filters.push((row) =>
            ["open", "acknowledged", "assigned", "in_progress", null].includes(
              row.status ?? null,
            ),
          );
        } else {
          throw new Error(`Unexpected query condition ${condition}`);
        }
        return chain;
      },
      is: (key: Column, value: unknown) => chain.eq(key, value),
      not: (key: Column, operator: string, value: unknown) => {
        expect(operator).toBe("is");
        expect(value).toBeNull();
        filters.push((row) => row[key] != null);
        return chain;
      },
      in: (key: Column, values: unknown[]) => {
        filters.push((row) => values.includes(row[key]));
        return chain;
      },
      gte: (key: Column, value: string) => {
        filters.push(
          (row) =>
            row[key] != null &&
            compareValue(key, row[key]) >= compareValue(key, value),
        );
        return chain;
      },
      lte: (key: Column, value: string) => {
        filters.push(
          (row) =>
            row[key] != null &&
            compareValue(key, row[key]) <= compareValue(key, value),
        );
        return chain;
      },
      lt: (key: Column, value: string) => {
        filters.push(
          (row) =>
            row[key] != null &&
            compareValue(key, row[key]) < compareValue(key, value),
        );
        return chain;
      },
      order: (key: Column, options?: { ascending: boolean }) => {
        sorts.push({ key, ascending: options?.ascending ?? true });
        return chain;
      },
      limit: (count: number) => {
        end = count;
        return chain;
      },
      range: (from: number, to: number) => {
        start = from;
        end = to + 1;
        return chain;
      },
      maybeSingle: async () => ({ data: data()[0] ?? null, error: null }),
      then: (resolve: (result: { data: Row[]; error: null }) => void) =>
        Promise.resolve({ data: data(), error: null }).then(resolve),
    };
    return chain;
  }
  return {
    from: (table: string) => {
      expect(table).toBe("maintenance_requests");
      return query();
    },
  } as unknown as Awaited<ReturnType<typeof createClient>>;
}

it("preserves the legacy window and browses the still-unseen exact history without skipping ties", async () => {
  const exact = Array.from({ length: 43 }, (_, index) =>
    repair(`exact-${String(index + 1).padStart(2, "0")}`),
  );
  const legacyRecent = repair("legacy-recent", {
    lease_id: null,
    reported_at: "2026-12-01T00:00:00Z",
  });
  const legacyOld = repair("legacy-old", {
    lease_id: null,
    reported_at: "2026-03-01T00:00:00Z",
  });
  const supabase = client([
    ...exact,
    legacyRecent,
    legacyOld,
    repair("elsewhere", { lease_id: "another-lease" }),
    repair("wrong-unit", { unit_id: "another-unit" }),
    repair("wrong-tenant", { tenant_id: "another-tenant" }),
    repair("wrong-landlord", { landlord_id: "another-landlord" }),
  ]);

  const latest = await readTenantRepairOverview(supabase, base);
  expect(latest.maintenance).toHaveLength(20);
  expect(
    latest.maintenance.find(({ id }) => id === legacyRecent.id)?.description,
  ).toBeUndefined();
  expect(latest.repairHistory?.nextHref).toBe(
    `/dashboard/rent?lease=${lease.id}&tab=repairs&repairPage=1#repair-history-heading`,
  );

  const older = await readTenantRepairOverview(supabase, {
    ...base,
    repairPage: 1,
  });
  expect(older.maintenance).toHaveLength(20);
  expect(older.maintenance[0]).toMatchObject({
    id: "exact-24",
    description: "Details exact-24",
  });
  expect(older.repairHistory?.previousHref).toBe(
    `/dashboard/rent?lease=${lease.id}&tab=repairs#repair-history-heading`,
  );
  expect(older.repairHistory?.nextHref).toContain("repairPage=2");

  const oldest = await readTenantRepairOverview(supabase, {
    ...base,
    repairPage: 2,
  });
  expect(oldest.maintenance.map(({ id }) => id)).toEqual([
    "exact-04",
    "exact-03",
    "exact-02",
    "exact-01",
  ]);
  expect(oldest.repairHistory?.nextHref).toBeUndefined();
  const allExact = [
    ...latest.maintenance,
    ...older.maintenance,
    ...oldest.maintenance,
  ]
    .filter(({ id }) => id !== legacyRecent.id)
    .map(({ id }) => id);
  expect(new Set(allExact)).toEqual(new Set(exact.map(({ id }) => id)));
});

it("finds actionable repairs outside the latest list using the lease and Nairobi day", async () => {
  const recent = Array.from({ length: 21 }, (_, index) =>
    repair(`result-${index}`, { reported_at: "2026-12-11T21:00:00Z" }),
  );
  const supabase = client([
    ...recent,
    repair("visit", { scheduled_date: day, scheduled_time_slot: "morning" }),
    repair("feedback", {
      status: "completed",
      completed_at: "2026-12-13T20:59:59Z",
    }),
    repair("tomorrow", {
      status: "completed",
      completed_at: "2026-12-13T21:00:00Z",
    }),
    repair("old-visit", { scheduled_date: "2026-12-12" }),
    ...[1, 2, 3].map((index) =>
      repair(`missing-visit-version-${index}`, {
        scheduled_date: day,
        visit_version: null,
      }),
    ),
    ...[1, 2, 3].map((index) =>
      repair(`missing-completion-version-${index}`, {
        status: "completed",
        completed_at: "2026-12-13T20:59:59.999Z",
        completion_version: null,
      }),
    ),
    repair("after-lease", { scheduled_date: "2027-01-01" }),
    repair("already-confirmed", {
      scheduled_date: day,
      visit_response: "confirmed",
    }),
    repair("already-fixed", {
      status: "closed",
      completed_at: "2026-12-13T20:59:59Z",
      completion_response: "fixed",
    }),
    repair("legacy-visit", { lease_id: null, scheduled_date: day }),
    repair("other-home-visit", { lease_id: "other-home", scheduled_date: day }),
  ]);

  const overview = await readTenantRepairOverview(supabase, base);
  expect(overview.maintenance.some(({ id }) => id === "visit")).toBe(false);
  expect(
    overview.awaitingRepairResponse.map(({ id, kind }) => [id, kind]),
  ).toEqual([
    ["visit", "visit"],
    ["feedback", "completion"],
  ]);
  expect(
    (await readTenantRepairOverview(supabase, { ...base, canRespond: false }))
      .awaitingRepairResponse,
  ).toEqual([]);

  const linked = await readTenantRepairOverview(supabase, {
    ...base,
    requestedRepair: "visit",
  });
  expect(linked.highlightedRepairId).toBe("visit");
  expect(linked.maintenance[0]?.id).toBe("visit");
  expect(
    (
      await readTenantRepairOverview(supabase, {
        ...base,
        requestedRepair: "other-home-visit",
      })
    ).requestedRepairUnavailable,
  ).toBe(true);
});
