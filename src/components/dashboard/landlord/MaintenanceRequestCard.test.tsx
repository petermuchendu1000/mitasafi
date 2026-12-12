import { render, screen } from "@testing-library/react";
import { MaintenanceRequestCard } from "./MaintenanceRequestCard";

it("links a shared maintenance card to the owner's request detail", () => {
  const id = "bf4c220e-3c62-4b28-a5aa-094a71f0be09";
  render(
    <MaintenanceRequestCard
      buildingId={null}
      item={{
        id,
        unitId: "unit",
        unitNumber: "4B",
        category: "plumbing",
        title: "Kitchen tap is leaking",
        description: "Water under the sink.",
        urgency: "high",
        status: "open",
        assignedTo: null,
        assignedPhone: null,
        estimatedCost: null,
        actualCost: null,
        costPaidBy: null,
        reportedAt: "2026-12-11",
        dueDate: null,
        completedAt: null,
        isOpen: true,
      }}
    />,
  );
  expect(
    screen.getByRole("link", {
      name: "Manage request for Kitchen tap is leaking",
    }),
  ).toHaveAttribute("href", `/dashboard/landlord/maintenance/${id}`);
});
