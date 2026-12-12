import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { getCachedRoles } from "@/lib/cache/queries";
import { createClient } from "@/lib/supabase/server";
import {
  listTeamAssignments,
  readTeamWorkspace,
  type TeamAssignment,
  type TeamRepair,
} from "@/lib/landlord/team-workspace";
import { updateTeamRepairStatus } from "./actions";
import PropertyTeamPage from "./page";

const refresh = jest.fn();

jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
  useRouter: () => ({ refresh }),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/cache/queries", () => ({ getCachedRoles: jest.fn() }));
jest.mock("@/components/dashboard/repair-photos", () => ({
  RepairPhotos: ({
    requestId,
    allowChanges,
  }: {
    requestId: string;
    allowChanges: boolean;
  }) => (
    <div
      data-testid="repair-photos"
      data-request={requestId}
      data-editable={allowChanges}
    >
      Photos
    </div>
  ),
}));
jest.mock("@/lib/landlord/team-workspace", () => ({
  listTeamAssignments: jest.fn(),
  readTeamWorkspace: jest.fn(),
}));
jest.mock("./actions", () => ({ updateTeamRepairStatus: jest.fn() }));

const actor = "d5b3c83f-2535-4d22-ad48-608e09b57048";
const landlord = "182eaf9b-ad5e-4a77-96d1-f33e08772d10";
const teamId = "6d68ec3a-8d03-4ccc-b008-8be202ab3a2c";
const secondId = "5169da0f-34e5-4af8-a5ce-fad45e1079e0";
const buildingId = "4bc3d466-4539-4fd1-b7af-a548fab1d42e";
const maintenanceId = "a51382de-74cd-4fbb-a75f-928c90b95705";
const timestamp = "2026-12-11T22:45:00Z";
const getUser = jest.fn();
const assignment: TeamAssignment = {
  id: teamId,
  landlordId: landlord,
  role: "caretaker",
  allProperties: false,
  buildingIds: [buildingId],
  propertyAccess: "view",
  maintenanceAccess: "all",
  maintenanceCategoryMode: "specific",
  maintenanceCategories: ["plumbing"],
};
const repair: TeamRepair = {
  id: maintenanceId,
  unitId: "12172067-b165-45d5-b389-fb449643c9a4",
  unitNumber: "4B",
  buildingId,
  buildingName: "Mwembe Court",
  title: "Kitchen tap leaking",
  description: "Check the inlet connection.",
  category: "plumbing",
  urgency: "high",
  status: "acknowledged",
  reportedAt: timestamp,
  updatedAt: timestamp,
  dueDate: "2026-12-14",
  completedAt: null,
  completionResponse: null,
  visit: null,
};
const workspace = {
  properties: [
    {
      id: buildingId,
      name: "Mwembe Court",
      area: "Ruiru",
      buildingType: "apartment",
    },
  ],
  repairs: [repair],
  propertyError: false,
  repairError: false,
  hasMoreProperties: false,
  hasMoreRepairs: false,
};

beforeEach(() => {
  jest.resetAllMocks();
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser },
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [], error: null });
  jest
    .mocked(listTeamAssignments)
    .mockResolvedValue({ assignments: [assignment], error: false });
  jest.mocked(readTeamWorkspace).mockResolvedValue(workspace);
});

it("normalizes a signed-out return address without looking up team assignments", async () => {
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(
    PropertyTeamPage({
      searchParams: Promise.resolve({
        assignment: teamId.toUpperCase(),
        properties: "02",
        repairs: ["4", "999999999999999999999"],
      }),
    }),
  ).rejects.toThrow(
    `/login?redirectTo=${encodeURIComponent(`/dashboard/team?assignment=${teamId}&properties=2`)}`,
  );
  expect(listTeamAssignments).not.toHaveBeenCalled();
});

it("renders the signed-in team's property and repair records without owner links", async () => {
  render(await PropertyTeamPage({}));
  expect(listTeamAssignments).toHaveBeenCalledWith(await createClient(), actor);
  expect(readTeamWorkspace).toHaveBeenCalledWith(
    await createClient(),
    assignment,
    1,
    1,
  );
  expect(
    screen.getByRole("heading", { name: "Property team", level: 1 }),
  ).toBeVisible();
  const item = screen.getByRole("listitem", { name: "Kitchen tap leaking" });
  expect(within(item).getByTestId("repair-photos")).toHaveAttribute(
    "data-request",
    maintenanceId,
  );
  expect(within(item).getByTestId("repair-photos")).toHaveAttribute(
    "data-editable",
    "false",
  );
  expect(within(item).getByText("Mwembe Court · Unit 4B")).toBeVisible();
  expect(within(item).getByText("Acknowledged")).toBeVisible();
  expect(within(item).getByText("12 Dec 2026")).toBeVisible();
  expect(within(item).getByText("14 Dec 2026")).toBeVisible();
  expect(
    within(item).getByRole("button", { name: "Start repair" }),
  ).toBeVisible();
  expect(screen.getByRole("heading", { name: "Mwembe Court" })).toBeVisible();
  expect(
    screen
      .getAllByRole("link")
      .every(
        (link) => !link.getAttribute("href")?.startsWith("/dashboard/landlord"),
      ),
  ).toBe(true);
});

it("keeps assignment and sibling pages while paging, then resets pages when switching assignments", async () => {
  jest.mocked(listTeamAssignments).mockResolvedValue({
    assignments: [assignment, { ...assignment, id: secondId, role: "manager" }],
    error: false,
  });
  jest.mocked(readTeamWorkspace).mockResolvedValue({
    ...workspace,
    hasMoreProperties: true,
    hasMoreRepairs: true,
  });
  render(
    await PropertyTeamPage({
      searchParams: Promise.resolve({
        assignment: secondId,
        properties: "2",
        repairs: "4",
      }),
    }),
  );
  expect(readTeamWorkspace).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ id: secondId }),
    2,
    4,
  );
  const properties = within(
    screen.getByRole("navigation", { name: "Property pages" }),
  );
  const maintenance = within(
    screen.getByRole("navigation", { name: "Maintenance pages" }),
  );
  expect(properties.getByRole("link", { name: "Next page" })).toHaveAttribute(
    "href",
    `/dashboard/team?assignment=${secondId}&properties=3&repairs=4`,
  );
  expect(
    maintenance.getByRole("link", { name: "Previous page" }),
  ).toHaveAttribute(
    "href",
    `/dashboard/team?assignment=${secondId}&properties=2&repairs=3`,
  );
  expect(
    screen.getByRole("link", { name: /Maintenance Staff/ }),
  ).toHaveAttribute("href", `/dashboard/team?assignment=${teamId}`);
});

it("does not load a stale selection or silently fall back to a different team", async () => {
  render(
    await PropertyTeamPage({
      searchParams: Promise.resolve({ assignment: secondId }),
    }),
  );
  expect(readTeamWorkspace).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent(
    "This team assignment is unavailable.",
  );
  expect(
    screen.getByRole("link", { name: "View available assignments" }),
  ).toHaveAttribute("href", "/dashboard/team");
});

it("limits the dashboard shortcut to accounts with a distinct product dashboard", async () => {
  const view = render(await PropertyTeamPage({}));
  expect(screen.queryByRole("link", { name: "Account dashboard" })).toBeNull();
  expect(screen.getByRole("link", { name: "MitaSafi" })).toHaveAttribute(
    "href",
    "/",
  );
  view.unmount();

  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "service_provider", isVerified: true }],
    error: null,
  });
  render(await PropertyTeamPage({}));
  expect(
    screen.getByRole("link", { name: "Account dashboard" }),
  ).toHaveAttribute("href", "/dashboard");
});

it("distinguishes an account with no active assignment from a read failure", async () => {
  jest
    .mocked(listTeamAssignments)
    .mockResolvedValue({ assignments: [], error: false });
  const view = render(await PropertyTeamPage({}));
  expect(
    screen.getByRole("heading", { name: "No active team assignment" }),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Use an invite code" }),
  ).toHaveAttribute("href", "/dashboard/team/claim");
  expect(screen.queryByRole("link", { name: "Account dashboard" })).toBeNull();
  view.unmount();
  jest
    .mocked(listTeamAssignments)
    .mockResolvedValue({ assignments: [], error: true });
  render(await PropertyTeamPage({}));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "We couldn’t load your team assignments.",
  );
  expect(screen.getByRole("button", { name: "Try again" })).toBeVisible();
  expect(readTeamWorkspace).not.toHaveBeenCalled();
});

it("explains unsupported permissions without querying unrelated modules", async () => {
  jest.mocked(listTeamAssignments).mockResolvedValue({
    assignments: [
      { ...assignment, propertyAccess: "none", maintenanceAccess: "none" },
    ],
    error: false,
  });
  render(await PropertyTeamPage({}));
  expect(
    screen.getByText(
      "This assignment does not include access to properties or maintenance.",
    ),
  ).toBeVisible();
  expect(readTeamWorkspace).not.toHaveBeenCalled();
});

it("keeps maintenance visible when a separate property read fails", async () => {
  jest
    .mocked(readTeamWorkspace)
    .mockResolvedValue({ ...workspace, propertyError: true });
  render(await PropertyTeamPage({}));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "We couldn’t load properties.",
  );
  expect(
    screen.getByRole("heading", { name: "Kitchen tap leaking" }),
  ).toBeVisible();
});

it("shows repair scope context without a property section or repair controls", async () => {
  jest.mocked(listTeamAssignments).mockResolvedValue({
    assignments: [
      { ...assignment, propertyAccess: "none", maintenanceAccess: "view" },
    ],
    error: false,
  });
  jest.mocked(readTeamWorkspace).mockResolvedValue({
    ...workspace,
    repairs: [
      {
        ...repair,
        visit: {
          date: "2026-12-15",
          timeSlot: "afternoon",
          response: "change_requested",
        },
      },
    ],
  });
  const view = render(await PropertyTeamPage({}));
  expect(screen.queryByRole("heading", { name: "Properties" })).toBeNull();
  expect(screen.getByText("View only")).toBeVisible();
  expect(screen.getByText("Mwembe Court · Unit 4B")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Mark complete" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Start repair" })).toBeNull();
  expect(screen.queryByRole("status")).toBeNull();
  const card = within(screen.getByRole("listitem", { name: repair.title }));
  expect(card.getByText("Repair visit")).toBeVisible();
  expect(card.getByText("15 Dec 2026")).toBeVisible();
  expect(card.getByText(/Afternoon/)).toBeVisible();
  expect(card.getByText("Renter asked for another time")).toBeVisible();
  expect(card.queryByRole("button", { name: /reschedule/i })).toBeNull();

  jest.mocked(readTeamWorkspace).mockResolvedValue({
    ...workspace,
    repairs: [
      {
        ...repair,
        visit: {
          date: "2026-12-16",
          timeSlot: null,
          response: "confirmed",
        },
      },
    ],
  });
  view.rerender(await PropertyTeamPage({}));
  expect(screen.getByText("Renter confirmed the date")).toBeVisible();
  expect(screen.getByText(/Time to be arranged/)).toBeVisible();
});

it("explains maintenance with no assigned categories and lets an empty later property page reset", async () => {
  jest.mocked(listTeamAssignments).mockResolvedValue({
    assignments: [{ ...assignment, maintenanceCategories: [] }],
    error: false,
  });
  jest
    .mocked(readTeamWorkspace)
    .mockResolvedValue({ ...workspace, properties: [], repairs: [] });
  render(
    await PropertyTeamPage({
      searchParams: Promise.resolve({ properties: "5" }),
    }),
  );
  expect(
    screen.getByText("No maintenance categories are assigned."),
  ).toBeVisible();
  const properties = within(screen.getByRole("region", { name: "Properties" }));
  expect(properties.getByText("No properties on this page.")).toBeVisible();
  expect(
    properties.getByRole("link", { name: "Back to first page" }),
  ).toHaveAttribute("href", `/dashboard/team?assignment=${teamId}`);
});

it("shows a recorded outcome to scoped view-only staff without adding repair controls", async () => {
  jest.mocked(listTeamAssignments).mockResolvedValue({
    assignments: [{ ...assignment, maintenanceAccess: "view" }],
    error: false,
  });
  jest.mocked(readTeamWorkspace).mockResolvedValue({
    ...workspace,
    repairs: [{ ...repair, completionResponse: "needs_attention" }],
  });
  const view = render(await PropertyTeamPage({}));
  const card = within(screen.getByRole("listitem", { name: repair.title }));
  expect(
    card.getByText("Renter reported the repair still needs attention"),
  ).toBeVisible();
  expect(card.queryByRole("button", { name: "Start repair" })).toBeNull();
  expect(card.queryByRole("button", { name: "Mark complete" })).toBeNull();

  jest.mocked(readTeamWorkspace).mockResolvedValue({
    ...workspace,
    repairs: [{ ...repair, status: "closed", completionResponse: "fixed" }],
  });
  view.rerender(await PropertyTeamPage({}));
  expect(card.getByText("Renter confirmed the repair is fixed")).toBeVisible();
  expect(card.queryByRole("button", { name: "Reopen request" })).toBeNull();
  expect(updateTeamRepairStatus).not.toHaveBeenCalled();
});

it("confirms a completion, reports a saved result and refreshes the assigned repair", async () => {
  jest.mocked(readTeamWorkspace).mockResolvedValue({
    ...workspace,
    repairs: [
      {
        ...repair,
        completionResponse: "needs_attention",
        visit: {
          date: "2026-12-16",
          timeSlot: "morning",
          response: "confirmed",
        },
      },
    ],
  });
  jest
    .mocked(updateTeamRepairStatus)
    .mockResolvedValue({ ok: true, status: "completed", renterNotified: true });
  render(await PropertyTeamPage({}));
  expect(screen.getByText("Renter confirmed the visit")).toBeVisible();
  expect(
    screen.getByText("Renter reported the repair still needs attention"),
  ).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
  expect(screen.getByRole("group")).toHaveAccessibleDescription(
    "Confirm that the work is finished. The renter may see this update in MitaSafi.",
  );
  expect(screen.queryByRole("status")).toBeNull();
  expect(updateTeamRepairStatus).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByRole("button", { name: "Mark complete" })).toHaveFocus();
  fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Confirm completion" })),
  );
  expect(updateTeamRepairStatus).toHaveBeenCalledWith(
    teamId,
    maintenanceId,
    "acknowledged",
    timestamp,
    "completed",
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Repair marked complete.",
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Update added to the renter’s notifications.",
  );
  expect(screen.getByRole("status")).toHaveFocus();
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole("button", { name: "Mark complete" })).toBeNull();
  expect(screen.queryByText("Repair visit")).toBeNull();
  expect(
    screen.queryByText("Renter reported the repair still needs attention"),
  ).toBeNull();
});

it("records a start without a renter notification and unlocks completion after refresh", async () => {
  jest.mocked(updateTeamRepairStatus).mockResolvedValue({
    ok: true,
    status: "in_progress",
    renterNotified: false,
  });
  const view = render(await PropertyTeamPage({}));
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Start repair" })),
  );

  const receipt = screen.getByRole("status");
  expect(receipt).toHaveTextContent("Repair marked in progress.");
  expect(receipt).toHaveTextContent("No renter notification was sent.");
  expect(receipt).not.toHaveTextContent(
    "Update added to the renter’s notifications.",
  );
  expect(screen.getByRole("button", { name: "Mark complete" })).toBeDisabled();

  jest.mocked(readTeamWorkspace).mockResolvedValue({
    ...workspace,
    repairs: [
      { ...repair, status: "in_progress", updatedAt: "2026-12-12T09:15:00Z" },
    ],
  });
  view.rerender(await PropertyTeamPage({}));
  expect(screen.getByRole("button", { name: "Mark complete" })).toBeEnabled();
  expect(screen.queryByRole("button", { name: "Reload repairs" })).toBeNull();
  expect(screen.getByRole("status")).toHaveTextContent(
    "No renter notification was sent.",
  );
});

it("blocks duplicate taps and drops a pending response overwritten by a newer revision", async () => {
  let resolveStart: (
    outcome: Awaited<ReturnType<typeof updateTeamRepairStatus>>,
  ) => void = jest.fn();
  jest.mocked(updateTeamRepairStatus).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        resolveStart = resolve;
      }),
  );
  const view = render(await PropertyTeamPage({}));
  const start = screen.getByRole("button", { name: "Start repair" });
  act(() => {
    fireEvent.click(start);
    fireEvent.click(start);
  });
  expect(updateTeamRepairStatus).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Saving…" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Mark complete" })).toBeDisabled();
  expect(screen.queryByRole("status")).toBeNull();

  const updatedAt = "2026-12-12T09:15:00Z";
  jest.mocked(readTeamWorkspace).mockResolvedValue({
    ...workspace,
    repairs: [{ ...repair, status: "in_progress", updatedAt }],
  });
  view.rerender(await PropertyTeamPage({}));
  const complete = screen.getByRole("button", { name: "Mark complete" });
  expect(complete).toBeEnabled();
  jest.mocked(updateTeamRepairStatus).mockResolvedValueOnce({
    ok: true,
    status: "completed",
    renterNotified: true,
  });
  fireEvent.click(complete);
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Confirm completion" })),
  );
  await act(async () =>
    resolveStart({ ok: false, error: "Old revision", reload: true }),
  );

  expect(updateTeamRepairStatus).toHaveBeenLastCalledWith(
    teamId,
    maintenanceId,
    "in_progress",
    updatedAt,
    "completed",
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "Repair marked complete.",
  );
  expect(screen.queryByRole("alert")).toBeNull();
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("requires a new confirmation when the repair changes while the prompt is open", async () => {
  const view = render(await PropertyTeamPage({}));
  fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
  expect(
    screen.getByRole("button", { name: "Confirm completion" }),
  ).toBeVisible();

  jest.mocked(readTeamWorkspace).mockResolvedValue({
    ...workspace,
    repairs: [{ ...repair, updatedAt: "2026-12-12T09:15:00Z" }],
  });
  view.rerender(await PropertyTeamPage({}));
  expect(
    screen.queryByRole("button", { name: "Confirm completion" }),
  ).toBeNull();
  expect(screen.getByRole("button", { name: "Mark complete" })).toBeEnabled();
  expect(updateTeamRepairStatus).not.toHaveBeenCalled();
});

it("rejects a stale repair snapshot on screen and prompts a reload before another mutation", async () => {
  jest.mocked(updateTeamRepairStatus).mockResolvedValue({
    ok: false,
    error: "This repair has changed.",
    reload: true,
  });
  render(await PropertyTeamPage({}));
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Start repair" })),
  );
  expect(updateTeamRepairStatus).toHaveBeenCalledWith(
    teamId,
    maintenanceId,
    "acknowledged",
    timestamp,
    "in_progress",
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "This repair has changed.",
  );
  expect(screen.getByRole("button", { name: "Reload repairs" })).toBeVisible();
  expect(screen.queryByRole("status")).toBeNull();
  expect(screen.queryByRole("button", { name: "Start repair" })).toBeNull();
  expect(refresh).not.toHaveBeenCalled();
});
