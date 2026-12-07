import { fireEvent, render, screen, within } from "@testing-library/react";
import { RentCollection } from "../RentCollection";
import type { RentOverview, RentRow } from "../rent-overview";

const late: RentRow = {
  leaseId: "lease-a",
  unitId: "unit-a",
  unitNumber: "A1",
  buildingId: "maple",
  buildingName: "Maple Court",
  tenantId: "tenant-a",
  tenantName: "Jordan N.",
  tenantPhone: "+254 700 000 011",
  currency: "KES",
  due: 200.25,
  paid: 100,
  balance: 100.25,
  status: "late",
  daysLate: 2,
  dueDate: "2026-12-01",
  graceEndsOn: "2026-12-06",
  leaseEnded: false,
};
const upcoming: RentRow = {
  ...late,
  leaseId: "lease-b",
  unitNumber: "B12",
  tenantName: "Alex K.",
  tenantPhone: "tel:anything",
  due: 220,
  paid: 0,
  balance: 220,
  status: "upcoming",
  daysLate: 0,
  dueDate: "2026-12-14",
  graceEndsOn: "2026-12-17",
};
const paid: RentRow = {
  ...late,
  leaseId: "lease-c",
  tenantName: "Sam B.",
  due: 100,
  paid: 250,
  balance: 0,
  status: "paid",
  daysLate: 0,
};
const dollar: RentRow = {
  ...upcoming,
  leaseId: "lease-d",
  buildingId: "garden",
  buildingName: "Garden House",
  tenantName: "Casey T.",
  unitNumber: "C2",
  currency: "USD",
  due: 10,
  balance: 10,
};

function renderOverview(overrides: Partial<RentOverview> = {}) {
  return render(
    <RentCollection
      report={{
        asOf: "2026-12-08",
        periodLabel: "December 2026",
        rows: [late, upcoming, paid, dollar],
        properties: [
          { id: "maple", name: "Maple Court" },
          { id: "garden", name: "Garden House" },
        ],
        history: [
          {
            key: "2026-11",
            label: "Nov 2026",
            buildingId: "maple",
            currency: "KES",
            expected: 500,
            collected: 430,
          },
          {
            key: "2026-12",
            label: "Dec 2026",
            buildingId: "maple",
            currency: "KES",
            expected: 520.25,
            collected: 200,
          },
          {
            key: "2026-12",
            label: "Dec 2026",
            buildingId: "garden",
            currency: "USD",
            expected: 10,
            collected: 0,
          },
        ],
        deposits: [{ buildingId: "maple", currency: "KES", amount: 100 }],
        ...overrides,
      }}
    />,
  );
}

test("credit on one lease never reduces the rent another lease still owes", () => {
  renderOverview();
  const summary = within(
    screen.getByRole("region", { name: "This month’s rent summary" }),
  );
  expect(summary.getByText("KES 320.25")).toBeInTheDocument();
  expect(summary.getByText("KES 200")).toBeInTheDocument();
  expect(summary.getByText("KES 100.25")).toBeInTheDocument();
  expect(
    summary.getByText("Overpayments recorded KES 150"),
  ).toBeInTheDocument();
  expect(summary.queryByText("USD 10")).not.toBeInTheDocument();
});

test("late partial payments are overdue, upcoming payments carry an actual date, and actions open the selected lease", () => {
  renderOverview();
  const future = within(
    screen.getByRole("heading", { name: "Alex K." }).closest("li")!,
  );
  expect(future.getByText("Upcoming")).toBeInTheDocument();
  expect(future.getByText("Due 14 Dec")).toBeInTheDocument();
  expect(future.queryByRole("link", { name: /^Call/ })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Overdue" }));
  expect(
    screen.queryByRole("heading", { name: "Alex K." }),
  ).not.toBeInTheDocument();
  expect(screen.getByText("2 days late")).toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: /View statement for Jordan/ }),
  ).toHaveAttribute(
    "href",
    "/dashboard/landlord/tenants/tenant-a/statement?lease=lease-a",
  );
  expect(screen.getByRole("link", { name: "Call Jordan N." })).toHaveAttribute(
    "href",
    "tel:+254700000011",
  );
});

test("property scope updates totals, row search and trend, with separate currencies", () => {
  renderOverview();
  expect(screen.getByLabelText("Currency")).toHaveValue("KES");
  fireEvent.change(screen.getByLabelText("Property"), {
    target: { value: "garden" },
  });
  expect(screen.getByRole("heading", { name: "Casey T." })).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Jordan N." }),
  ).not.toBeInTheDocument();
  const trend = within(
    screen.getByRole("region", { name: "Rent over the last 6 months" }),
  );
  expect(trend.getByText("USD 10")).toBeInTheDocument();
  expect(trend.queryByText("KES 430")).not.toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "missing" },
  });
  expect(
    screen.getByRole("heading", { name: "No matching leases" }),
  ).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
  expect(screen.getByRole("heading", { name: "Casey T." })).toBeInTheDocument();
});

test("withholds currency totals for leases whose unit has no currency", () => {
  renderOverview({
    rows: [{ ...late, currency: null }],
    history: [],
    deposits: [],
  });
  expect(
    screen.getByRole("heading", { name: "Currency missing" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("region", { name: "This month’s rent summary" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("heading", { name: "Jordan N." }),
  ).toBeInTheDocument();
});

test("paginates long portfolios and resets to page one for a changed search", () => {
  renderOverview({
    rows: Array.from({ length: 21 }, (_, index) => ({
      ...late,
      leaseId: `lease-${index}`,
      tenantName: `Tenant ${index + 1}`,
    })),
  });
  expect(screen.getByText("Showing 1–20 of 21")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Next page" }));
  expect(
    screen.getByRole("heading", { name: "Tenant 21" }),
  ).toBeInTheDocument();
  fireEvent.change(screen.getByRole("searchbox"), {
    target: { value: "Tenant 1" },
  });
  expect(screen.getByRole("heading", { name: "Tenant 1" })).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Tenant 21" }),
  ).not.toBeInTheDocument();
});
