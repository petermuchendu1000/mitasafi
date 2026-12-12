import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { getCachedRoles } from "@/lib/cache/queries";
import { createClient } from "@/lib/supabase/server";
import { updateLandlordRepair } from "../actions";
import LandlordRepairPage from "./page";

const refresh = jest.fn();
const getUser = jest.fn();
const from = jest.fn();
const owner = "b12d5042-bb45-434b-b1bc-98ee562baa51";
const requestId = "bf4c220e-3c62-4b28-a5aa-094a71f0be09";
const unit = "b8bdc074-ccda-42aa-a8ba-67349efaaf2d";
const building = "4ed6d634-2976-4358-afbb-ad93b67f697f";
const revision = "2026-12-11T22:30:00Z";
const request = {
  id: requestId,
  unit_id: unit,
  tenant_id: "350b2dd0-d53e-4d93-a47a-a4654ee453ed",
  title: "Kitchen tap is leaking",
  description: "Water collects below the sink after the tap is turned off.",
  category: "plumbing",
  urgency: "high",
  status: "acknowledged",
  reported_at: "2026-12-11T21:00:00Z",
  acknowledged_at: "2026-12-11T22:10:00Z",
  scheduled_date: null,
  scheduled_time_slot: null,
  completed_at: null,
  updated_at: revision,
  preferred_time: "After 9 in the morning",
  access_instructions: "Call before entering the unit.",
  assigned_to: null,
  due_date: null,
};

jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
  notFound: () => {
    throw new Error("not found");
  },
  useRouter: () => ({ refresh }),
}));
jest.mock("@/lib/cache/queries", () => ({ getCachedRoles: jest.fn() }));
jest.mock("@/components/dashboard/repair-photos", () => ({
  RepairPhotos: ({ requestId, allowChanges }: { requestId: string; allowChanges: boolean }) => (
    <div data-testid="repair-photos" data-request={requestId} data-editable={allowChanges}>Photos</div>
  ),
}));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/landlord/repair-workflow", () => ({
  ...jest.requireActual("@/lib/landlord/repair-workflow"),
  repairToday: () => "2026-12-12",
}));
jest.mock("../actions", () => ({ updateLandlordRepair: jest.fn() }));

function query(data: unknown) {
  return {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error: null }),
  };
}

let requests: ReturnType<typeof query>;
let units: ReturnType<typeof query>;
let buildings: ReturnType<typeof query>;

function open(id = requestId) {
  return LandlordRepairPage({ params: Promise.resolve({ id }) });
}

beforeEach(() => {
  jest.resetAllMocks();
  requests = query(request);
  units = query({ id: unit, unit_number: "4B", building_id: building });
  buildings = query({ id: building, name: "Mwembe Court" });
  const tables: Record<string, ReturnType<typeof query>> = {
    maintenance_requests: requests,
    units,
    buildings,
  };
  from.mockImplementation((table: string) => tables[table]);
  getUser.mockResolvedValue({ data: { user: { id: owner } }, error: null });
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: true }],
    error: null,
  });
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser },
    from,
  } as unknown as Awaited<ReturnType<typeof createClient>>);
});

it("checks validity and identity before reading a request", async () => {
  await expect(open("wrong-format")).rejects.toThrow("not found");
  expect(from).not.toHaveBeenCalled();
  getUser.mockResolvedValue({ data: { user: null }, error: null });
  await expect(open()).rejects.toThrow(
    `/login?redirectTo=${encodeURIComponent(`/dashboard/landlord/maintenance/${requestId}`)}`,
  );
  getUser.mockResolvedValue({ data: { user: { id: owner } }, error: null });
  jest.mocked(getCachedRoles).mockResolvedValue({ roles: [], error: null });
  await expect(open()).rejects.toThrow("/dashboard");
  expect(from).not.toHaveBeenCalled();
});

it("loads the owned request and only links an owned unit and building", async () => {
  render(await open(requestId.toUpperCase()));
  expect(requests.eq.mock.calls).toEqual([
    ["id", requestId],
    ["landlord_id", owner],
  ]);
  expect(units.eq.mock.calls).toEqual([
    ["id", unit],
    ["landlord_id", owner],
  ]);
  expect(buildings.eq.mock.calls).toEqual([
    ["id", building],
    ["landlord_id", owner],
  ]);
  expect(
    screen.getByRole("heading", { name: request.title, level: 1 }),
  ).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Mwembe Court · Unit 4B" }),
  ).toHaveAttribute(
    "href",
    `/dashboard/landlord/buildings/${building}/units/${unit}`,
  );
  expect(screen.getByText(request.description)).toBeVisible();
  expect(screen.getByText(request.access_instructions)).toBeVisible();
  expect(screen.getAllByText("12 Dec 2026").length).toBeGreaterThan(0);
  expect(screen.getByText("No date scheduled")).toBeVisible();
});

it("opens a read-only photo panel for the verified request location", async () => {
  const view = render(await open());
  expect(screen.getByTestId("repair-photos"))
    .toHaveAttribute("data-request", requestId);
  expect(screen.getByTestId("repair-photos"))
    .toHaveAttribute("data-editable", "false");
  view.unmount();
  units.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  render(await open());
  expect(screen.queryByTestId("repair-photos")).toBeNull();
});

it("treats an unowned request as absent and offers retry for a read error", async () => {
  requests.maybeSingle.mockResolvedValueOnce({ data: null, error: null });
  await expect(open()).rejects.toThrow("not found");
  expect(from).not.toHaveBeenCalledWith("units");
  requests.maybeSingle.mockResolvedValueOnce({
    data: null,
    error: { message: "internal failure" },
  });
  render(await open());
  expect(
    screen.getByRole("heading", { name: "Couldn’t load this request" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    `/dashboard/landlord/maintenance/${requestId}`,
  );
  expect(screen.queryByText("internal failure")).toBeNull();
});

it("keeps the request readable when a related property is unavailable", async () => {
  buildings.maybeSingle.mockResolvedValue({
    data: null,
    error: { message: "cannot load building" },
  });
  render(await open());
  expect(screen.getByText("Unit 4B")).toBeVisible();
  expect(screen.queryByRole("link", { name: "Unit 4B" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Start repair" })).toBeNull();
  expect(screen.getByRole("link", { name: "Refresh request" })).toBeVisible();
});

it("lets landlords manage requests for their standalone units", async () => {
  units.maybeSingle.mockResolvedValue({
    data: { id: unit, unit_number: "4B", building_id: null },
    error: null,
  });
  render(await open());
  expect(from).not.toHaveBeenCalledWith("buildings");
  expect(screen.getByText("Unit 4B")).toBeVisible();
  expect(screen.getByRole("button", { name: "Start repair" })).toBeVisible();
});

it("saves the visit with the exact displayed revision and shows only the saved server data", async () => {
  jest
    .mocked(updateLandlordRepair)
    .mockResolvedValue({ ok: true, changed: true });
  const view = render(await open());
  fireEvent.click(screen.getByRole("button", { name: "Schedule visit" }));
  const date = screen.getByLabelText("Visit date");
  expect(date).toHaveFocus();
  expect(date).toHaveAttribute("min", "2026-12-12");
  fireEvent.change(date, { target: { value: "2026-12-15" } });
  fireEvent.change(screen.getByLabelText("Time slot (optional)"), {
    target: { value: "afternoon" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save visit" }));
  expect(await screen.findByText("Visit saved.")).toBeVisible();
  expect(updateLandlordRepair).toHaveBeenCalledWith({
    requestId,
    displayedStatus: "acknowledged",
    displayedUpdatedAt: revision,
    operation: "schedule",
    scheduledDate: "2026-12-15",
    scheduledTimeSlot: "afternoon",
  });
  expect(refresh).toHaveBeenCalledTimes(1);
  expect(screen.getByText("No date scheduled")).toBeVisible();
  expect(screen.getByRole("button", { name: "Schedule visit" })).toBeDisabled();

  requests.maybeSingle.mockResolvedValue({
    data: {
      ...request,
      updated_at: "2026-12-12T10:00:00Z",
      scheduled_date: "2026-12-15",
      scheduled_time_slot: "afternoon",
    },
    error: null,
  });
  view.rerender(await open());
  expect(screen.getByText("15 Dec 2026")).toBeVisible();
  expect(screen.getByText(/Afternoon/)).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Reschedule visit" }),
  ).toBeEnabled();
});

it("shows a legacy slot and confirms clearing it without sending date values", async () => {
  requests.maybeSingle.mockResolvedValue({
    data: {
      ...request,
      scheduled_date: "2026-12-13",
      scheduled_time_slot: "From 10 to 11:30",
    },
    error: null,
  });
  jest
    .mocked(updateLandlordRepair)
    .mockResolvedValue({ ok: true, changed: true });
  render(await open());
  const visit = screen.getByRole("region", { name: "Repair visit" });
  expect(within(visit).getByText(/From 10 to 11:30/)).toBeVisible();
  fireEvent.click(within(visit).getByRole("button", { name: "Clear visit" }));
  expect(
    within(visit).getByRole("heading", { name: "Clear the visit date?" }),
  ).toHaveFocus();
  fireEvent.click(
    within(visit).getByRole("button", { name: "Clear visit date" }),
  );
  expect(await screen.findByText("Visit cleared.")).toBeVisible();
  expect(updateLandlordRepair).toHaveBeenCalledWith({
    requestId,
    displayedStatus: "acknowledged",
    displayedUpdatedAt: revision,
    operation: "clear_schedule",
  });
});

it("requires confirmation, restores keyboard focus and suppresses stale writes", async () => {
  jest.mocked(updateLandlordRepair).mockResolvedValue({
    ok: false,
    error: "This request changed. Refresh it.",
    reload: true,
  });
  render(await open());
  fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
  expect(
    screen.getByRole("heading", { name: "Mark this repair complete?" }),
  ).toHaveFocus();
  expect(updateLandlordRepair).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(screen.getByRole("button", { name: "Mark complete" })).toHaveFocus();

  fireEvent.click(screen.getByRole("button", { name: "Mark complete" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm completion" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "This request changed.",
  );
  expect(
    await screen.findByRole("link", { name: "Refresh request" }),
  ).toHaveAttribute("href", `/dashboard/landlord/maintenance/${requestId}`);
  expect(screen.getByRole("button", { name: "Mark complete" })).toBeDisabled();
  expect(updateLandlordRepair).toHaveBeenCalledTimes(1);
});

it("offers completed-request actions, including verified reopening", async () => {
  requests.maybeSingle.mockResolvedValue({
    data: {
      ...request,
      status: "completed",
      completed_at: "2026-12-12T09:00:00Z",
    },
    error: null,
  });
  jest
    .mocked(updateLandlordRepair)
    .mockResolvedValue({ ok: true, changed: true });
  render(await open());
  expect(screen.queryByRole("button", { name: "Schedule visit" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Start repair" })).toBeNull();
  expect(screen.getByRole("button", { name: "Close request" })).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: "Reopen request" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm reopening" }));
  await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
  expect(updateLandlordRepair).toHaveBeenCalledWith({
    requestId,
    displayedStatus: "completed",
    displayedUpdatedAt: revision,
    operation: "reopen",
  });
});
