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
const reportingLease = "5859c908-0c9f-4c21-8ca2-3de49a36fa35";
const revision = "2026-12-11T22:30:00Z";
const request = {
  id: requestId,
  unit_id: unit,
  tenant_id: "350b2dd0-d53e-4d93-a47a-a4654ee453ed",
  lease_id: reportingLease,
  title: "Kitchen tap is leaking",
  description: "Water collects below the sink after the tap is turned off.",
  category: "plumbing",
  urgency: "high",
  status: "acknowledged",
  reported_at: "2026-12-11T21:00:00Z",
  acknowledged_at: "2026-12-11T22:10:00Z",
  scheduled_date: null,
  scheduled_time_slot: null,
  visit_response: null,
  completed_at: null,
  completion_response: null,
  completion_responded_at: null,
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
    is: jest.fn().mockReturnThis(),
    lte: jest.fn().mockReturnThis(),
    neq: jest.fn().mockReturnThis(),
    or: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({ data, error: null }),
  };
}

let requests: ReturnType<typeof query>;
let units: ReturnType<typeof query>;
let buildings: ReturnType<typeof query>;
let leases: ReturnType<typeof query>;

function open(id = requestId) {
  return LandlordRepairPage({ params: Promise.resolve({ id }) });
}

beforeEach(() => {
  jest.resetAllMocks();
  requests = query(request);
  units = query({ id: unit, unit_number: "4B", building_id: building });
  buildings = query({ id: building, name: "Mwembe Court" });
  leases = query(null);
  const tables: Record<string, ReturnType<typeof query>> = {
    maintenance_requests: requests,
    units,
    buildings,
    leases,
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
  expect(screen.getByTestId("repair-photos")).toHaveAttribute(
    "data-request",
    requestId,
  );
  expect(screen.getByTestId("repair-photos")).toHaveAttribute(
    "data-editable",
    "false",
  );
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
  expect(await screen.findByText("15 Dec 2026")).toBeVisible();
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

it("shows a response is pending only for the exact eligible reporting lease", async () => {
  requests.maybeSingle.mockResolvedValue({
    data: { ...request, scheduled_date: "2026-12-15" },
    error: null,
  });
  leases.maybeSingle.mockResolvedValue({
    data: { end_date: "2026-12-15" },
    error: null,
  });
  const view = render(await open());
  const visit = screen.getByRole("region", { name: "Repair visit" });
  expect(visit).toHaveAttribute("id", "repair-visit");
  expect(
    within(visit).getByText("Awaiting the renter’s response"),
  ).toBeVisible();
  expect(within(visit).getByText(/Time to be arranged/)).toBeVisible();
  expect(leases.eq.mock.calls).toEqual([
    ["id", reportingLease],
    ["tenant_id", request.tenant_id],
    ["landlord_id", owner],
    ["unit_id", unit],
    ["status", "active"],
    ["tenant.created_by", owner],
    ["building_id", building],
  ]);
  expect(leases.neq).toHaveBeenCalledWith("tenant.user_id", owner);
  expect(leases.lte).toHaveBeenCalledWith("start_date", "2026-12-12");
  expect(leases.select).toHaveBeenCalledWith(
    "start_date,end_date,tenant:tenants!leases_tenant_id_fkey!inner(id)",
  );

  for (const result of [
    { data: { end_date: "2026-12-14" }, error: null },
    { data: null, error: null },
    { data: null, error: { message: "Lease unavailable" } },
  ]) {
    leases.maybeSingle.mockResolvedValue(result);
    view.rerender(await open());
    expect(screen.queryByText("Awaiting the renter’s response")).toBeNull();
    expect(
      screen.getByRole("button", { name: "Reschedule visit" }),
    ).toBeVisible();
  }

  leases.maybeSingle.mockClear();
  requests.maybeSingle.mockResolvedValue({
    data: { ...request, lease_id: null, scheduled_date: "2026-12-15" },
    error: null,
  });
  view.rerender(await open());
  expect(leases.maybeSingle).not.toHaveBeenCalled();
  expect(screen.queryByText("Awaiting the renter’s response")).toBeNull();
});

it("shows the current response and keeps rescheduling in the same visit panel", async () => {
  requests.maybeSingle.mockResolvedValue({
    data: {
      ...request,
      scheduled_date: "2026-12-15",
      scheduled_time_slot: "morning",
      visit_response: "change_requested",
    },
    error: null,
  });
  const view = render(await open());
  const visit = screen.getByRole("region", { name: "Repair visit" });
  expect(
    within(visit).getByText("Renter asked for another time"),
  ).toBeVisible();
  expect(
    within(visit).getByText(/current visit stays scheduled/),
  ).toBeVisible();
  const reschedule = within(visit).getByRole("button", {
    name: "Reschedule visit",
  });
  expect(reschedule).toHaveClass("action-primary");
  fireEvent.click(reschedule);
  expect(within(visit).getByLabelText("Visit date")).toHaveFocus();
  expect(within(visit).getByLabelText("Visit date")).toHaveValue("2026-12-15");

  requests.maybeSingle.mockResolvedValue({
    data: {
      ...request,
      updated_at: "2026-12-12T10:00:00Z",
      scheduled_date: "2026-12-16",
      visit_response: "confirmed",
    },
    error: null,
  });
  view.rerender(await open());
  expect(screen.getByText("Renter confirmed the date")).toBeVisible();
  expect(screen.queryByText("Renter asked for another time")).toBeNull();
  expect(from).not.toHaveBeenCalledWith("leases");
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

it("shows a pending outcome only while the exact reporting lease can receive a response", async () => {
  const completed = {
    ...request,
    status: "closed",
    completed_at: "2026-12-11T22:15:00Z",
  };
  requests.maybeSingle.mockResolvedValue({ data: completed, error: null });
  leases.maybeSingle.mockResolvedValue({
    data: { start_date: "2026-12-12", end_date: "2026-12-12" },
    error: null,
  });
  const view = render(await open());
  const reply = screen.getByRole("region", { name: "Renter’s response" });
  expect(reply).toHaveAttribute("id", "repair-outcome");
  expect(
    within(reply).getByText("Awaiting the renter’s response"),
  ).toBeVisible();
  expect(leases.eq).toHaveBeenCalledWith("id", reportingLease);
  expect(leases.eq).toHaveBeenCalledWith("tenant_id", request.tenant_id);
  expect(leases.eq).toHaveBeenCalledWith("building_id", building);
  expect(screen.getByRole("button", { name: "Reopen request" })).toBeVisible();

  for (const lease of [
    { start_date: "2026-12-13", end_date: null },
    { start_date: "2026-11-01", end_date: "2026-12-11" },
    null,
  ]) {
    leases.maybeSingle.mockResolvedValue({ data: lease, error: null });
    view.rerender(await open());
    expect(
      screen.queryByRole("region", { name: "Renter’s response" }),
    ).toBeNull();
    expect(
      screen.getByRole("button", { name: "Reopen request" }),
    ).toBeVisible();
  }

  expect(screen.getByRole("region", { name: "Update status" })).toHaveAttribute(
    "id",
    "repair-outcome",
  );
  leases.maybeSingle.mockClear();
  requests.maybeSingle.mockResolvedValue({
    data: { ...completed, lease_id: null },
    error: null,
  });
  view.rerender(await open());
  expect(
    screen.queryByRole("region", { name: "Renter’s response" }),
  ).toBeNull();
  expect(leases.maybeSingle).not.toHaveBeenCalled();
});

it.each([
  ["fixed", "closed", "Renter confirmed the repair is fixed", "Reopen request"],
  [
    "needs_attention",
    "acknowledged",
    "Renter reported the repair still needs attention",
    "Start repair",
  ],
] as const)(
  "shows the recorded %s outcome on its notification anchor",
  async (response, status, label, action) => {
    const recordedAt = "2026-12-11T22:30:00Z";
    requests.maybeSingle.mockResolvedValue({
      data: {
        ...request,
        status,
        completion_response: response,
        completion_responded_at: recordedAt,
      },
      error: null,
    });
    const view = render(await open());
    const reply = screen.getByRole("region", { name: "Renter’s response" });
    expect(reply).toHaveAttribute("id", "repair-outcome");
    expect(within(reply).getByText(label)).toBeVisible();
    expect(within(reply).getByText("12 Dec 2026")).toHaveAttribute(
      "datetime",
      recordedAt,
    );
    expect(
      within(screen.getByRole("region", { name: "Update status" })).getByRole(
        "button",
        { name: action },
      ),
    ).toBeVisible();
    expect(leases.maybeSingle).not.toHaveBeenCalled();

    units.maybeSingle.mockResolvedValue({ data: null, error: null });
    view.rerender(await open());
    expect(
      screen.queryByRole("region", { name: "Renter’s response" }),
    ).toBeNull();
  },
);
