import { fireEvent, render, screen, within } from "@testing-library/react";
import { MaintenanceList } from "./MaintenanceList";
import type { MaintenanceCardItem } from "@/components/dashboard/landlord/MaintenanceRequestCard";

const refresh = jest.fn();
jest.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

function repair(n: number): MaintenanceCardItem {
  return {
    id: `repair-${n}`,
    unitId: "a1",
    unitNumber: "A1",
    buildingId: null,
    category: "plumbing",
    title: `Request ${n}`,
    description: "Blocked pipe",
    urgency: "normal",
    status: "open",
    assignedTo: null,
    assignedPhone: null,
    estimatedCost: null,
    actualCost: null,
    costPaidBy: null,
    reportedAt: "2026-12-12",
    dueDate: null,
    completedAt: null,
    isOpen: true,
  };
}

it("distinguishes an unavailable queue from an empty portfolio and offers retry", () => {
  render(<MaintenanceList items={[]} buildings={[]} readFailed />);
  expect(screen.getByRole("alert")).toHaveTextContent(/couldn’t load/i);
  expect(screen.queryByText("No maintenance requests")).toBeNull();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("keeps all results searchable while rendering one page of cards", () => {
  render(
    <MaintenanceList
      items={Array.from({ length: 50 }, (_, n) => repair(n + 1))}
      buildings={[]}
    />,
  );
  expect(screen.getByText("1–24 of 50")).toBeVisible();
  const pagination = screen.getByRole("navigation", {
    name: "Maintenance pages",
  });
  expect(
    within(pagination).getByRole("button", { name: "Previous page" }),
  ).toBeDisabled();
  fireEvent.click(
    within(pagination).getByRole("button", { name: "Next page" }),
  );
  expect(screen.getByText("25–48 of 50")).toBeVisible();
  expect(screen.getByRole("heading", { name: "Request 35" })).toBeVisible();
  expect(screen.queryByRole("heading", { name: "Request 50" })).toBeNull();
  fireEvent.change(
    screen.getByRole("textbox", { name: "Search maintenance requests" }),
    { target: { value: "Request 50" } },
  );
  expect(screen.getByRole("heading", { name: "Request 50" })).toBeVisible();
  expect(
    screen.queryByRole("navigation", { name: "Maintenance pages" }),
  ).toBeNull();
});
