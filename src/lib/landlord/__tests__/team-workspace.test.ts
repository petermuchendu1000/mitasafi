/** @jest-environment node */

import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import {
  findTeamRepair,
  listTeamAssignments,
  readTeamWorkspace,
  type TeamAssignment,
} from "../team-workspace";

jest.mock("server-only", () => ({}), { virtual: true });

const landlordId = "12000000-0000-4000-8000-000000000000";
const memberId = "23000000-0000-4000-8000-000000000000";
const buildingId = "34000000-0000-4000-8000-000000000000";
const repairId = "45000000-0000-4000-8000-000000000000";
const unitId = "56000000-0000-4000-8000-000000000000";

const assignment: TeamAssignment = {
  id: "67000000-0000-4000-8000-000000000000",
  landlordId,
  role: "caretaker",
  allProperties: false,
  buildingIds: [buildingId],
  propertyAccess: "none",
  maintenanceAccess: "view",
  maintenanceCategoryMode: "specific",
  maintenanceCategories: ["plumbing"],
};
const staffRow = {
  id: assignment.id,
  landlord_id: landlordId,
  staff_role: "caretaker",
  all_properties: false,
  building_ids: [buildingId],
  access_property: "none",
  access_maintenance: "view",
  maintenance_category_mode: "specific",
  maintenance_categories: ["plumbing"],
};
const repairRow = {
  id: repairId,
  unit_id: unitId,
  title: "Sink leak",
  description: "Water is collecting below the kitchen sink.",
  category: "plumbing",
  urgency: null,
  status: null,
  reported_at: "2026-11-20T08:00:00Z",
  updated_at: "2026-11-20T08:00:00Z",
  due_date: null,
  completed_at: null,
  scheduled_date: "2026-12-15",
  scheduled_time_slot: "morning",
  visit_response: "change_requested",
  unit: {
    unit_number: "A1",
    building_id: buildingId,
    building: { name: "Cedar Court" },
  },
};

function fixtureClient(...responses: Response[]) {
  const requests: URL[] = [];
  const client = createClient<Database>(
    "https://team-db.example.test",
    "fixture-anon-key",
    {
      auth: { autoRefreshToken: false, persistSession: false },
      global: {
        fetch: async (input, init) => {
          requests.push(new URL(new Request(input, init).url));
          const response = responses.shift();
          if (!response) throw new Error("Unexpected team workspace request");
          return response;
        },
      },
    },
  );
  return { client, requests };
}

it("lists only this member's active staff records and keeps separate same-owner scopes", async () => {
  const secondId = "77000000-0000-4000-8000-000000000000";
  const { client, requests } = fixtureClient(
    Response.json([
      staffRow,
      {
        ...staffRow,
        id: secondId,
        access_property: "all",
        maintenance_categories: [],
      },
    ]),
  );

  await expect(listTeamAssignments(client, memberId)).resolves.toEqual({
    assignments: [
      assignment,
      {
        ...assignment,
        id: secondId,
        propertyAccess: "all",
        maintenanceCategories: [],
      },
    ],
    error: false,
  });
  expect(requests).toHaveLength(1);
  const [request] = requests;
  expect(request.pathname).toBe("/rest/v1/property_staff");
  expect(request.searchParams.get("user_id")).toBe(`eq.${memberId}`);
  expect(request.searchParams.get("status")).toBe("eq.active");
  expect(request.searchParams.get("landlord_id")).toBe(`neq.${memberId}`);
  expect(request.searchParams.get("select")).not.toMatch(/phone|email|notes/);
});

it("keeps loading assignments beyond the first assignment batch", async () => {
  const firstBatch = Array.from({ length: 100 }, (_, index) => ({
    ...staffRow,
    id: `67000000-0000-4000-8000-${String(index).padStart(12, "0")}`,
  }));
  const last = "67000000-0000-4000-8000-000000000100";
  const { client, requests } = fixtureClient(
    Response.json(firstBatch),
    Response.json([{ ...staffRow, id: last }]),
  );

  const result = await listTeamAssignments(client, memberId);
  expect(result.error).toBe(false);
  expect(result.assignments).toHaveLength(101);
  expect(result.assignments.at(-1)?.id).toBe(last);
  expect(requests[1].searchParams.get("id")).toBe(
    `gt.${firstBatch.at(-1)?.id}`,
  );
});

it("loads scoped repair context without opening the properties panel", async () => {
  const { client, requests } = fixtureClient(Response.json([repairRow]));

  const workspace = await readTeamWorkspace(client, assignment, 1, 2);
  expect(workspace.properties).toEqual([]);
  expect(workspace.repairs).toEqual([
    {
      id: repairId,
      unitId,
      unitNumber: "A1",
      buildingId,
      buildingName: "Cedar Court",
      title: repairRow.title,
      description: repairRow.description,
      category: "plumbing",
      urgency: null,
      status: null,
      reportedAt: repairRow.reported_at,
      updatedAt: repairRow.updated_at,
      dueDate: null,
      completedAt: null,
      visit: {
        date: repairRow.scheduled_date,
        timeSlot: "morning",
        response: "change_requested",
      },
    },
  ]);
  expect(requests).toHaveLength(1);
  const [request] = requests;
  expect(request.pathname).toBe("/rest/v1/maintenance_requests");
  expect(request.searchParams.get("landlord_id")).toBe(`eq.${landlordId}`);
  expect(request.searchParams.get("unit.landlord_id")).toBe(`eq.${landlordId}`);
  expect(request.searchParams.get("unit.building.landlord_id")).toBe(
    `eq.${landlordId}`,
  );
  expect(request.searchParams.get("unit.building_id")).toBe(
    `in.(${buildingId})`,
  );
  expect(request.searchParams.get("category")).toBe("in.(plumbing)");
  expect(request.searchParams.get("order")).toBe(
    "reported_at.desc.nullslast,id.desc",
  );
  expect(request.searchParams.get("limit")).toBe("21");
  expect(request.searchParams.get("offset")).toBe("20");
  expect(request.searchParams.get("select")).toContain(
    "units!maintenance_requests_unit_id_fkey!inner",
  );
  expect(request.searchParams.get("select")).toContain(
    "scheduled_date,scheduled_time_slot,visit_response",
  );
  expect(request.searchParams.get("select")).not.toMatch(
    /cost|tenant_|assigned_|instructions/,
  );
});

it("keeps properties paged within the assigned buildings and fetches no repairs when they are disabled", async () => {
  const rows = Array.from({ length: 21 }, (_, index) => ({
    id: String(index),
    name: `Building ${index}`,
    area: "Westlands",
    building_type: "apartment",
  }));
  const { client, requests } = fixtureClient(Response.json(rows));
  const workspace = await readTeamWorkspace(
    client,
    {
      ...assignment,
      propertyAccess: "all",
      maintenanceAccess: "none",
    },
    3,
    1,
  );

  expect(workspace.properties).toHaveLength(20);
  expect(workspace.properties[0]).toEqual({
    id: "0",
    name: "Building 0",
    area: "Westlands",
    buildingType: "apartment",
  });
  expect(workspace.hasMoreProperties).toBe(true);
  expect(workspace.repairs).toEqual([]);
  expect(requests).toHaveLength(1);
  const [request] = requests;
  expect(request.pathname).toBe("/rest/v1/buildings");
  expect(request.searchParams.get("select")).toBe("id,name,area,building_type");
  expect(request.searchParams.get("landlord_id")).toBe(`eq.${landlordId}`);
  expect(request.searchParams.get("id")).toBe(`in.(${buildingId})`);
  expect(request.searchParams.get("order")).toBe("name.asc,id.asc");
  expect(request.searchParams.get("limit")).toBe("21");
  expect(request.searchParams.get("offset")).toBe("40");
});

it("includes standalone units and any category only in the matching all-properties grant", async () => {
  const standaloneRepair = {
    ...repairRow,
    category: "electrical",
    unit: { unit_number: "Studio", building_id: null, building: null },
  };
  const { client, requests } = fixtureClient(Response.json([standaloneRepair]));
  const workspace = await readTeamWorkspace(
    client,
    {
      ...assignment,
      allProperties: true,
      maintenanceCategoryMode: "all",
    },
    1,
    1,
  );

  expect(workspace.repairs).toEqual([
    expect.objectContaining({
      id: repairId,
      unitNumber: "Studio",
      buildingId: null,
      buildingName: null,
    }),
  ]);
  expect(requests[0].searchParams.get("landlord_id")).toBe(`eq.${landlordId}`);
  expect(requests[0].searchParams.get("unit.landlord_id")).toBe(
    `eq.${landlordId}`,
  );
  expect(requests[0].searchParams.has("unit.building_id")).toBe(false);
  expect(requests[0].searchParams.has("category")).toBe(false);
});

it.each([
  { allProperties: false, buildingIds: [] },
  { maintenanceCategoryMode: "specific" as const, maintenanceCategories: [] },
])(
  "leaves empty assignment restrictions empty without querying property or repairs",
  async (restriction) => {
    const { client, requests } = fixtureClient();
    const scoped = { ...assignment, ...restriction };

    await expect(readTeamWorkspace(client, scoped, 1, 1)).resolves.toEqual({
      properties: [],
      repairs: [],
      propertyError: false,
      repairError: false,
      hasMoreProperties: false,
      hasMoreRepairs: false,
    });
    await expect(findTeamRepair(client, scoped, repairId)).resolves.toEqual({
      repair: null,
      error: false,
    });
    expect(requests).toEqual([]);
  },
);

it("uses the same repair scope for the action's verified row lookup", async () => {
  const { client, requests } = fixtureClient(Response.json([]));
  await expect(findTeamRepair(client, assignment, repairId)).resolves.toEqual({
    repair: null,
    error: false,
  });
  expect(requests[0].searchParams.get("id")).toBe(`eq.${repairId}`);
  expect(requests[0].searchParams.get("unit.building_id")).toBe(
    `in.(${buildingId})`,
  );
  expect(requests[0].searchParams.get("category")).toBe("in.(plumbing)");
});

it("keeps a failed property read distinct from a successful repair page", async () => {
  const { client } = fixtureClient(
    Response.json(
      { code: "42501", message: "Permission denied in fixture" },
      { status: 403 },
    ),
    Response.json(
      Array.from({ length: 21 }, (_, index) => ({
        ...repairRow,
        id: String(index),
      })),
    ),
  );
  const workspace = await readTeamWorkspace(
    client,
    {
      ...assignment,
      propertyAccess: "view",
    },
    1,
    1,
  );

  expect(workspace.propertyError).toBe(true);
  expect(workspace.repairError).toBe(false);
  expect(workspace.properties).toEqual([]);
  expect(workspace.repairs).toHaveLength(20);
  expect(workspace.hasMoreRepairs).toBe(true);
});
