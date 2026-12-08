import { render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import RentalIncomePage from "./page";

jest.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(url);
  },
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedUser: jest.fn(),
  getCachedRoles: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("./RentalIncomeReview", () => ({
  RentalIncomeReview: ({
    month,
    property,
  }: {
    month: string;
    property: string;
  }) => (
    <p>
      Review {month} {property}
    </p>
  ),
}));

const actor = "30000000-0000-4000-8000-000000000001";
const scope = "building:30000000-0000-4000-8000-00000000000a";
const emptyScope = "unit:30000000-0000-4000-8000-00000000000b";
const period = "2026-11";
const report = {
  month: `${period}-01`,
  scope,
  count: 26,
  totals: {
    received: 3400.25,
    palpluss: 3000.25,
    ledger: 400,
    flagged: 1,
    excluded: 2,
    unresolved: 3,
  },
  properties: [
    {
      key: scope,
      label: "Acacia Court",
      received: 3400.25,
      count: 26,
      flagged: 1,
    },
    {
      key: emptyScope,
      label: "Standalone B2",
      received: 0,
      count: 0,
      flagged: 0,
    },
  ],
  rows: [
    {
      id: "30000000-0000-4000-8000-000000000004",
      received_on: "2026-11-22",
      period: "2026-10",
      property_label: "Acacia Court",
      unit_label: "A8",
      amount: 3400.25,
      source: "ledger",
      currency_basis: "legacy_unit",
      needs_review: true,
    },
  ],
};

const rpc = jest.fn();
const respond = jest.fn();
const basePath = "/dashboard/landlord/reports/rental-income";
const page = (
  query: {
    month?: string | string[];
    property?: string | string[];
    page?: string;
  } = {},
) => RentalIncomePage({ searchParams: Promise.resolve(query) });

beforeAll(() => {
  Object.defineProperty(window.AbortSignal, "timeout", {
    configurable: true,
    value: () => new AbortController().signal,
  });
});

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .spyOn(Date, "now")
    .mockReturnValue(new Date("2026-12-08T21:00:00Z").getTime());
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: actor }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: respond });
  respond.mockResolvedValue({ data: report, error: null });
});

afterEach(() => jest.restoreAllMocks());

test("separates payment date and rent month and preserves selected scope in review, evidence and pagination", async () => {
  render(
    await page({ month: period, property: scope.toUpperCase(), page: "2" }),
  );
  expect(rpc).toHaveBeenCalledWith("get_landlord_erits_collections", {
    p_actor_id: actor,
    p_month: `${period}-01`,
    p_limit: 25,
    p_offset: 25,
    p_scope: scope,
  });
  expect(screen.getByRole("combobox", { name: "Property" })).toHaveValue(scope);
  expect(screen.getByRole("option", { name: "Standalone B2" })).toBeVisible();
  expect(screen.getByText(`Review ${period} ${scope}`)).toBeVisible();
  const totals = within(screen.getByRole("region", { name: "Rent received" }));
  expect(totals.getByText("KES 3,400.25")).toBeVisible();
  expect(totals.getByText("KES 3,000.25")).toBeVisible();
  expect(totals.getByText("KES 400")).toBeVisible();
  const payments = within(
    screen.getByRole("region", { name: "Recorded payments" }),
  );
  expect(payments.getByText("22 Nov 2026")).toHaveAttribute(
    "dateTime",
    "2026-11-22",
  );
  expect(payments.getByText("October 2026")).toBeVisible();
  expect(payments.getByText("Needs review")).toBeVisible();
  expect(
    screen.getByRole("link", { name: "Download evidence CSV" }),
  ).toHaveAttribute(
    "href",
    `${basePath}/export?month=${period}&property=${encodeURIComponent(scope)}`,
  );
  expect(screen.getByRole("link", { name: "Previous" })).toHaveAttribute(
    "href",
    `${basePath}?month=${period}&property=${encodeURIComponent(scope)}#rental-income-receipts`,
  );
  expect(screen.getByRole("link", { name: "Open KRA eRITS" })).toHaveAttribute(
    "href",
    "https://erits.kra.go.ke",
  );
});

test("shows evidence caveats and an explicitly scoped option on the portfolio view", async () => {
  respond.mockResolvedValueOnce({
    data: { ...report, scope: null },
    error: null,
  });
  render(await page({ month: period }));
  expect(rpc).toHaveBeenCalledWith(
    "get_landlord_erits_collections",
    expect.not.objectContaining({ p_scope: expect.any(String) }),
  );
  expect(screen.getByRole("combobox", { name: "Property" })).toHaveValue("");
  expect(screen.getByText("1 payment needs review.")).toBeVisible();
  expect(
    screen.getByText("2 confirmed rent records were excluded."),
  ).toBeVisible();
  expect(
    screen.getByText("3 unconfirmed rent records were left out."),
  ).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "Review by property" }),
  ).toBeVisible();
  expect(screen.queryByText(/^Review 2026-/)).not.toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Next" })).toHaveAttribute(
    "href",
    `${basePath}?month=${period}&page=2#rental-income-receipts`,
  );
});

test("keeps a zero-record property available for review without inferring its income", async () => {
  respond.mockResolvedValueOnce({
    data: {
      ...report,
      scope: emptyScope,
      count: 0,
      totals: {
        received: 0,
        palpluss: 0,
        ledger: 0,
        flagged: 0,
        excluded: 0,
        unresolved: 0,
      },
      rows: [],
    },
    error: null,
  });
  render(await page({ month: period, property: emptyScope }));
  expect(
    screen.getByText("No rent payments were recorded for this selection."),
  ).toBeVisible();
  expect(screen.getByText(`Review ${period} ${emptyScope}`)).toBeVisible();
  expect(screen.queryByRole("link", { name: "Next" })).not.toBeInTheDocument();
});

test("rejects malformed filters and an unauthorized or mismatched property without showing portfolio totals", async () => {
  const view = render(
    await page({ month: period, property: [scope, emptyScope] }),
  );
  expect(
    screen.getByRole("heading", { name: "Choose a valid month and property" }),
  ).toBeVisible();
  expect(rpc).not.toHaveBeenCalled();
  respond.mockResolvedValueOnce({ data: null, error: null });
  view.rerender(await page({ month: period, property: emptyScope }));
  expect(
    screen.getByRole("heading", { name: "Property unavailable" }),
  ).toBeVisible();
  view.rerender(await page({ month: period, property: emptyScope }));
  expect(
    screen.getByRole("heading", { name: "Couldn’t load the worksheet" }),
  ).toBeVisible();
  expect(
    screen.queryByRole("link", { name: "Download evidence CSV" }),
  ).not.toBeInTheDocument();
  expect(screen.queryByText("KES 3,400.25")).not.toBeInTheDocument();
});

test("checks the landlord role before the scoped data read", async () => {
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: false }],
    error: null,
  });
  await expect(page({ month: period })).rejects.toThrow("/dashboard");
  expect(rpc).not.toHaveBeenCalled();
});
