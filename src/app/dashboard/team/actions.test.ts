import { revalidatePath } from "next/cache";
import { findTeamRepair, listTeamAssignments } from "@/lib/landlord/team-workspace";
import { createClient } from "@/lib/supabase/server";
import { updateTeamRepairStatus } from "./actions";

jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));
jest.mock("@/lib/landlord/team-workspace", () => ({
  listTeamAssignments: jest.fn(),
  findTeamRepair: jest.fn(),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));

const assignment = {
  id: "f128be2d-690e-43fb-bd4e-6a2c22b7f443",
  landlordId: "99e07eae-cc96-4094-8566-c6aafc195318",
  role: "caretaker",
  allProperties: false,
  buildingIds: ["33a56e88-1c9d-47b7-84ff-c8efc43d91e4"],
  propertyAccess: "none",
  maintenanceAccess: "all",
  maintenanceCategoryMode: "specific",
  maintenanceCategories: ["plumbing"],
} as const;

const repair = {
  id: "5d095bb8-b83e-4cc0-96a0-b891f2fd7b04",
  unitId: "22406045-8e1d-43e2-b3a2-c964275c9d8d",
  unitNumber: "A1",
  buildingId: assignment.buildingIds[0],
  buildingName: "Cedar House",
  title: "Leaking tap",
  description: "The kitchen tap leaks.",
  category: "plumbing",
  urgency: "normal",
  status: "open",
  reportedAt: "2026-12-10T09:00:00+00:00",
  updatedAt: "2026-12-10T09:15:00.123456+00:00",
  dueDate: null,
  completedAt: null,
  visit: null,
};

const assignmentRow = { ...assignment, buildingIds: [...assignment.buildingIds], maintenanceCategories: [...assignment.maintenanceCategories] };
const assignments = jest.mocked(listTeamAssignments);
const findRepair = jest.mocked(findTeamRepair);
const getClient = jest.mocked(createClient);

function mockClient(
  saved: { id: string; status: string } | null = { id: repair.id, status: "in_progress" },
  error: { code: string } | null = null,
  user: { id: string } | null = { id: "signed-in-staff" },
) {
  const query = {
    update: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    is: jest.fn().mockReturnThis(),
    select: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data: saved, error }),
  };
  const client = {
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user }, error: null }) },
    from: jest.fn().mockReturnValue(query),
  };
  getClient.mockResolvedValue(client as unknown as Awaited<ReturnType<typeof createClient>>);
  return { client, query };
}

beforeEach(() => {
  jest.clearAllMocks();
  assignments.mockResolvedValue({ assignments: [assignmentRow], error: false });
  findRepair.mockResolvedValue({ repair, error: false });
  mockClient();
});

it("saves status with owner, unit, category and revision guards", async () => {
  const { client, query } = mockClient();

  await expect(updateTeamRepairStatus(assignment.id, repair.id, repair.status, repair.updatedAt, "in_progress"))
    .resolves.toEqual({ ok: true, status: "in_progress" });
  expect(assignments).toHaveBeenCalledWith(client, "signed-in-staff");
  expect(findRepair).toHaveBeenCalledWith(client, assignmentRow, repair.id);
  expect(query.update).toHaveBeenCalledWith({ status: "in_progress" });
  expect(query.eq.mock.calls).toEqual([
    ["id", repair.id], ["landlord_id", assignment.landlordId], ["unit_id", repair.unitId],
    ["category", repair.category], ["status", repair.status], ["updated_at", repair.updatedAt],
  ]);
  expect(query.select).toHaveBeenCalledWith("id,status");
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/team");
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/landlord/maintenance");
  expect(revalidatePath).toHaveBeenCalledWith("/dashboard/rent");
});

it("completes a legacy open request with an explicit completion time", async () => {
  const { query } = mockClient({ id: repair.id, status: "completed" });
  findRepair.mockResolvedValue({ repair: { ...repair, status: null, updatedAt: null }, error: false });

  await expect(updateTeamRepairStatus(assignment.id, repair.id, null, null, "completed"))
    .resolves.toEqual({ ok: true, status: "completed" });
  expect(query.update).toHaveBeenCalledWith({ status: "completed", completed_at: expect.any(String) });
  expect(query.is.mock.calls).toEqual([["status", null], ["updated_at", null]]);
});

it("requires an authenticated session and an active edit assignment", async () => {
  const denied = mockClient(null, null, null);
  await expect(updateTeamRepairStatus(assignment.id, repair.id, "open", repair.updatedAt, "completed"))
    .resolves.toMatchObject({ ok: false });
  expect(assignments).not.toHaveBeenCalled();
  expect(denied.query.update).not.toHaveBeenCalled();

  const viewer = mockClient();
  assignments.mockResolvedValue({ assignments: [{ ...assignmentRow, maintenanceAccess: "view" }], error: false });
  await expect(updateTeamRepairStatus(assignment.id, repair.id, "open", repair.updatedAt, "completed"))
    .resolves.toMatchObject({ ok: false, reload: true });
  expect(findRepair).not.toHaveBeenCalled();
  expect(viewer.query.update).not.toHaveBeenCalled();
});

it("does not write a request outside the selected scope or with a stale revision", async () => {
  const { query } = mockClient();
  findRepair.mockResolvedValueOnce({ repair: null, error: false })
    .mockResolvedValueOnce({ repair: { ...repair, status: "assigned" }, error: false });
  for (let attempt = 0; attempt < 2; attempt++) {
    await expect(updateTeamRepairStatus(assignment.id, repair.id, "open", repair.updatedAt, "completed"))
      .resolves.toMatchObject({ ok: false, reload: true });
  }
  expect(query.update).not.toHaveBeenCalled();
});

it.each([null, { code: "42501" }])("does not claim success when the write recheck fails", async (error) => {
  mockClient(null, error);
  await expect(updateTeamRepairStatus(assignment.id, repair.id, "open", repair.updatedAt, "completed"))
    .resolves.toMatchObject({ ok: false, reload: true });
  expect(revalidatePath).not.toHaveBeenCalled();
});

it("rejects closed requests and invalid IDs before touching the database", async () => {
  await expect(updateTeamRepairStatus(assignment.id, repair.id, "closed", repair.updatedAt, "completed"))
    .resolves.toMatchObject({ ok: false });
  await expect(updateTeamRepairStatus("invalid", repair.id, "open", repair.updatedAt, "completed"))
    .resolves.toMatchObject({ ok: false });
  expect(getClient).not.toHaveBeenCalled();
});
