import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { AnchorHTMLAttributes } from "react";
import {
  removeStaffMember,
  saveStaffMember,
  setStaffStatus,
} from "../settings/actions";
import { propertyTeamPath } from "@/lib/security/route-access";
import { siteUrl } from "@/lib/site/urls";
import { UsersClient, type StaffRow } from "./UsersClient";

jest.mock("../settings/actions", () => ({
  removeStaffMember: jest.fn(),
  saveStaffMember: jest.fn(),
  setStaffStatus: jest.fn(),
}));
jest.mock("next/link", () => function Link(props: AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...props} />;
});

const member: StaffRow = {
  id: "team-member",
  firstName: "Asha",
  lastName: "Mwangi",
  fullName: "Asha Mwangi",
  email: "asha@example.test",
  phone: "+254700000001",
  staffRole: "custom",
  status: "active",
  buildingIds: ["property", "unavailable-property"],
  allProperties: false,
  levels: {
    access_property: "all",
    access_maintenance: "all",
    access_invoice: "all",
    access_expense: "all",
  },
  categoryMode: "specific",
  maintenanceCategories: ["plumbing"],
  linked: true,
};

const paused = {
  ...member,
  id: "paused",
  fullName: "John Kamau",
  status: "suspended",
};
const pending = {
  ...member,
  id: "pending",
  fullName: "Jane Achieng",
  status: "invited",
  linked: false,
};

function open(staffEnabled = true, staff = [member, paused, pending]) {
  return render(
    <UsersClient
      staffEnabled={staffEnabled}
      staff={staff}
      buildings={[{ id: "property", name: "Acacia Court" }]}
    />,
  );
}

jest.setTimeout(15_000);
beforeEach(() => jest.resetAllMocks());

it("keeps scoped permission summaries and revocation controls when setup is off", () => {
  open(false);
  expect(screen.getByText("Team setup is off.")).toBeVisible();
  expect(screen.getByText("Linked")).toBeVisible();
  expect(screen.getByText("Awaiting account link")).toBeVisible();
  expect(screen.getByText("Paused")).toBeVisible();
  expect(screen.getAllByText("View only", { exact: false })).toHaveLength(3);
  expect(screen.queryByText("Expenses")).not.toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Pause Asha Mwangi" }),
  ).toBeEnabled();
  expect(
    screen.getByRole("button", { name: "Remove John Kamau" }),
  ).toBeEnabled();
  expect(
    screen.queryByRole("button", { name: "New user" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Edit Asha Mwangi" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Restore John Kamau" }),
  ).not.toBeInTheDocument();
});

it("shows effective choices in the editor and preserves the maintenance scope", async () => {
  jest
    .mocked(saveStaffMember)
    .mockResolvedValue({ success: true, access: "pending" });
  open(true, [member]);
  fireEvent.click(screen.getByRole("button", { name: "Edit Asha Mwangi" }));
  const properties = within(
    screen.getByRole("combobox", { name: "Properties access" }),
  );
  expect(
    properties.getByRole("option", { name: "View and edit" }),
  ).toBeInTheDocument();
  const invoices = within(
    screen.getByRole("combobox", { name: "Invoices and payments access" }),
  );
  expect(
    invoices.getByRole("option", { name: "View only" }),
  ).toBeInTheDocument();
  expect(
    invoices.queryByRole("option", { name: "View and edit" }),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("combobox", { name: "Expenses access" }),
  ).not.toBeInTheDocument();
  expect(
    screen.getByRole("radio", { name: "Specific categories" }),
  ).toBeChecked();
  expect(screen.getByRole("checkbox", { name: "Plumbing" })).toBeChecked();

  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save user" }));
  });

  expect(screen.getByText("Saved. Awaiting account link.")).toHaveAttribute(
    "role",
    "status",
  );
  const submitted = jest.mocked(saveStaffMember).mock.calls[0][1];
  expect(submitted.levels.access_invoice).toBe("view");
  expect(submitted.levels).not.toHaveProperty("access_expense");
  expect(submitted.buildingIds).toEqual(["property"]);
  expect(submitted.maintenanceCategories).toEqual(["plumbing"]);
  expect(submitted).not.toHaveProperty("allowCustomCategory");
});

it("raises a pause failure and confirms removal before applying it", async () => {
  jest
    .mocked(setStaffStatus)
    .mockResolvedValue({
      success: false,
      error: "This team record is no longer available.",
    });
  jest.mocked(removeStaffMember).mockResolvedValue({ success: true });
  open(false);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Pause Asha Mwangi" }));
  });
  expect(screen.getByRole("alert")).toHaveTextContent(
    "This team record is no longer available.",
  );

  fireEvent.click(screen.getByRole("button", { name: "Remove John Kamau" }));
  expect(removeStaffMember).not.toHaveBeenCalled();
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Remove user" }));
  });
  expect(screen.getByText("John Kamau was removed.")).toHaveAttribute("role", "status");
  expect(removeStaffMember).toHaveBeenCalledWith(paused.id);
});

it("shares a generic workspace link while existing access stays active with setup off", async () => {
  const savedClipboard = Object.getOwnPropertyDescriptor(window.navigator, "clipboard");
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  try {
    open(false);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Share workspace link" }));
    });
    expect(writeText).toHaveBeenCalledWith(siteUrl(propertyTeamPath));
    expect(screen.getByText("Team workspace link copied")).toHaveAttribute("role", "status");
  } finally {
    if (savedClipboard) Object.defineProperty(window.navigator, "clipboard", savedClipboard);
    else Reflect.deleteProperty(window.navigator, "clipboard");
  }
});
