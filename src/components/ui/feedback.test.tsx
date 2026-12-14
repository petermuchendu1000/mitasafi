import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { SuccessModal } from "./SuccessModal";
import { ToastProvider, useToast } from "./Toast";

function ToastExample() {
  const toast = useToast();
  return (
    <button
      onClick={() => toast.error("Couldn’t save", "Review the postcode.")}
    >
      Save
    </button>
  );
}

function SuccessExample() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Publish listing</button>
      <SuccessModal
        isOpen={open}
        onClose={() => setOpen(false)}
        title="Listing published"
        message="Renters can now see your listing."
        primaryAction={{ label: "Open listing", href: "/listings/overview" }}
      />
    </>
  );
}

it("announces a full toast message and keeps it visible during keyboard interaction", () => {
  jest.useFakeTimers();
  try {
    render(
      <ToastProvider>
        <ToastExample />
      </ToastProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Save" }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "Couldn’t save Review the postcode.",
    );
    const close = screen.getByRole("button", { name: "Dismiss notification" });
    act(() => close.focus());
    act(() => jest.advanceTimersByTime(6100));
    expect(close).toBeInTheDocument();

    act(() => screen.getByRole("button", { name: "Save" }).focus());
    act(() => jest.advanceTimersByTime(6100));
    expect(close).not.toBeInTheDocument();
  } finally {
    jest.useRealTimers();
  }
});

it("names the confirmation dialog and returns focus on Escape", () => {
  const prototype = HTMLDialogElement.prototype;
  const originalShow = Object.getOwnPropertyDescriptor(prototype, "showModal");
  const originalClose = Object.getOwnPropertyDescriptor(prototype, "close");
  Object.defineProperty(prototype, "showModal", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.setAttribute("open", "");
      this.querySelector("button")?.focus();
    },
  });
  Object.defineProperty(prototype, "close", {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.removeAttribute("open");
    },
  });

  try {
    render(<SuccessExample />);
    const publish = screen.getByRole("button", { name: "Publish listing" });
    publish.focus();
    fireEvent.click(publish);

    const dialog = screen.getByRole("dialog", { name: "Listing published" });
    expect(dialog).toHaveAccessibleDescription(
      "Renters can now see your listing.",
    );
    expect(screen.getByRole("link", { name: "Open listing" })).toHaveAttribute(
      "href",
      "/listings/overview",
    );
    fireEvent(dialog, new Event("cancel", { cancelable: true }));
    expect(dialog).not.toBeInTheDocument();
    expect(publish).toHaveFocus();
  } finally {
    if (originalShow)
      Object.defineProperty(prototype, "showModal", originalShow);
    else Reflect.deleteProperty(prototype, "showModal");
    if (originalClose) Object.defineProperty(prototype, "close", originalClose);
    else Reflect.deleteProperty(prototype, "close");
  }
});
