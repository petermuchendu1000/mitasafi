/** @jest-environment jsdom */

import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { saveResidentContact } from "./actions";
import { ResidentContactForm } from "./ResidentContactForm";

jest.mock("./actions", () => ({ saveResidentContact: jest.fn() }));

const saveContact = jest.mocked(saveResidentContact);

beforeEach(() => saveContact.mockReset());

test("keeps the contact inputs after a failed save and confirms a successful retry", async () => {
  saveContact
    .mockResolvedValueOnce({ ok: false, message: "Try again." })
    .mockResolvedValueOnce({
      ok: true,
      contact: { name: "Building office", phone: "+254201234567" },
    });
  render(<ResidentContactForm buildingId="building-a" initial={null} />);

  const name = screen.getByLabelText("Contact name");
  const phone = screen.getByLabelText("Phone number");
  fireEvent.change(name, { target: { value: "Building office" } });
  fireEvent.change(phone, { target: { value: "020 123 4567" } });
  fireEvent.click(screen.getByRole("button", { name: "Share contact with residents" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Try again.");
  expect(name).toHaveValue("Building office");
  expect(phone).toHaveValue("020 123 4567");

  fireEvent.click(await screen.findByRole("button", { name: "Share contact with residents" }));
  expect(await screen.findByRole("status")).toHaveTextContent("Contact shared in My Home.");
  expect(phone).toHaveValue("+254201234567");
  expect(saveContact).toHaveBeenLastCalledWith("building-a", {
    name: "Building office",
    phone: "020 123 4567",
  });
});

test("lets the owner remove a published contact", async () => {
  saveContact.mockResolvedValue({ ok: true, contact: null });
  render(
    <ResidentContactForm
      buildingId="building-a"
      initial={{ name: "Building office", phone: "+254201234567" }}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Stop sharing" }));

  expect(await screen.findByRole("status")).toHaveTextContent("Contact removed from My Home.");
  await waitFor(() => expect(screen.getByLabelText("Contact name")).toHaveValue(""));
  expect(screen.queryByRole("button", { name: "Stop sharing" })).not.toBeInTheDocument();
  expect(saveContact).toHaveBeenCalledWith("building-a", null);
});
