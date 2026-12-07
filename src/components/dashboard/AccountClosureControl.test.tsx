import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AccountClosureControl } from "./AccountClosureControl";

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

it("requires explicit confirmation and keeps failed requests recoverable", async () => {
  const requestAction = jest
    .fn()
    .mockResolvedValueOnce({ success: false, error: "Try again" })
    .mockResolvedValueOnce({ success: true });
  render(
    <AccountClosureControl
      request={{ requested: false, requestedAt: null }}
      requestAction={requestAction}
    />,
  );

  fireEvent.click(
    screen.getByRole("button", { name: "Request account closure" }),
  );
  const input = screen.getByRole("textbox", { name: "Type DELETE to confirm" });
  const submit = screen.getByRole("button", { name: "Send request" });
  expect(
    screen.getByRole("heading", { name: "Request account closure?" }),
  ).toHaveFocus();
  expect(submit).toBeDisabled();
  fireEvent.change(input, { target: { value: "DELETE" } });
  fireEvent.click(submit);

  expect(await screen.findByRole("alert")).toHaveTextContent("Try again");
  expect(input).toHaveValue("DELETE");
  await waitFor(() => expect(submit).toBeEnabled());
  fireEvent.click(submit);

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Request received",
  );
  expect(requestAction.mock.calls).toEqual([["DELETE"], ["DELETE"]]);
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

it("shows a pending historical request even if its date is unreadable", () => {
  render(
    <AccountClosureControl
      request={{ requested: true, requestedAt: null }}
      requestAction={jest.fn()}
    />,
  );
  expect(screen.getByRole("status")).toHaveTextContent(
    "You asked to close this account",
  );
  expect(
    screen.queryByRole("button", { name: "Request account closure" }),
  ).not.toBeInTheDocument();
});
