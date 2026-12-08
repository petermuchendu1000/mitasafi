import { render, screen } from "@testing-library/react";
import { buildLeaseDirectory } from "@/lib/landlord/lease-directory";
import { LeaseDirectory } from "./LeaseDirectory";

test("shows each deposit in its unit currency and links to the verified lookup", () => {
  const lease = "30000000-0000-4000-8000-00000000000a";
  const data = buildLeaseDirectory({
    leases: [
      {
        id: lease,
        unit_id: "unit",
        tenant_id: "tenant",
        status: "terminated",
        lease_type: "fixed",
        start_date: "2026-01-01",
        end_date: "2026-11-01",
        monthly_rent: 700,
        deposit_amount: 750,
        deposit_status: "partially_refunded",
        rent_due_day: 1,
        lease_document_url: null,
        other_documents: null,
      },
    ],
    units: [
      {
        id: "unit",
        building_id: "building",
        unit_number: "C3",
        currency: "usd ",
      },
    ],
    tenants: [{ id: "tenant", full_name: "Grace Wanjiru", phone: null }],
    buildings: [{ id: "building", name: "Acacia House" }],
    today: { year: 2026, month: 12, day: 8 },
  });
  render(<LeaseDirectory {...data} />);

  const links = screen.getAllByRole("link", {
    name: /USD 750 Partly refunded Security deposit for Grace/,
  });
  expect(links.length).toBeGreaterThan(0);
  expect(links[0]).toHaveAttribute(
    "href",
    `/dashboard/landlord/rent/deposits?lease=${lease}`,
  );
  expect(screen.getByRole("link", { name: /View deposits/ })).toHaveAttribute(
    "href",
    "/dashboard/landlord/rent/deposits",
  );
  expect(screen.queryByText("KES 750")).not.toBeInTheDocument();
});
