import { render, screen } from "@testing-library/react";
import { buildStatement, type StatementLease } from "@/lib/landlord/statement";
import { StatementView } from "./StatementView";

const lease: StatementLease = {
  id: "lease-a",
  unit_label: "B2",
  building_label: "Maple Court",
  start_date: "2026-09-01",
  end_date: null,
  monthly_rent: 3500,
  rent_due_day: 5,
  grace_period_days: 2,
  deposit_amount: 0,
};
const kesBill = "30000000-0000-4000-8000-000000000001";
const usdBill = "30000000-0000-4000-8000-000000000002";
const clearBill = "30000000-0000-4000-8000-000000000003";

test("links the responsive statement rows to the exact unpaid KES bill only", () => {
  const statement = buildStatement(
    lease,
    [],
    { year: 2026, month: 12, day: 10 },
    36,
    {
      startsOn: "2026-10-01",
      bills: [
        {
          id: kesBill,
          periodStart: "2026-10-01",
          dueOn: "2026-10-05",
          graceEndsOn: "2026-10-07",
          currency: "KES",
          amount: 4000,
        },
        {
          id: usdBill,
          periodStart: "2026-11-01",
          dueOn: "2026-11-05",
          graceEndsOn: "2026-11-07",
          currency: "USD",
          amount: 40,
        },
        {
          id: clearBill,
          periodStart: "2026-12-01",
          dueOn: "2026-12-05",
          graceEndsOn: "2026-12-07",
          currency: "KES",
          amount: 4000,
          cashPaid: 4000,
        },
      ],
    },
  );
  render(
    <StatementView
      tenantName="Test tenant"
      generatedOn="2026-12-10"
      statements={[{ lease, currency: "KES", status: "active", statement }]}
    />,
  );
  const links = screen.getAllByRole("link", {
    name: "Payment plan for Oct 2026 rent",
  });
  expect(links).toHaveLength(2);
  for (const link of links)
    expect(link).toHaveAttribute(
      "href",
      `/dashboard/landlord/rent/payment-plans?bill=${kesBill}`,
    );
  expect(
    screen.queryByRole("link", { name: /Payment plan for (Nov|Dec)/ }),
  ).not.toBeInTheDocument();
});
