import { act, fireEvent, render, screen } from "@testing-library/react";
import { VerificationActions } from "../VerificationActions";

const approve = jest.fn();
const reject = jest.fn();
const refresh = jest.fn();

jest.mock("@/lib/services/admin-verification", () => ({
  approveVerification: (...args: unknown[]) => approve(...args),
  rejectVerification: (...args: unknown[]) => reject(...args),
}));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

const props = {
  providerId: "provider-id",
  submittedAt: "2026-12-06T09:00:00Z",
  documents: [
    { id: "id-document", documentType: "national_id" },
    { id: "selfie-document", documentType: "selfie_with_id" },
  ],
  reloadHref: "/admin/verifications/provider-id?filter=pending&page=2",
};

function button(name: string) {
  return screen.getByRole("button", { name });
}

beforeEach(() => {
  jest.resetAllMocks();
});

it("requires explicit approval confirmation and locks the pending decision", async () => {
  let finish: (result: { success: boolean }) => void = () => {};
  approve.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(<VerificationActions {...props} canApprove />);

  fireEvent.click(button("Approve verification"));
  expect(
    screen.getByRole("heading", { name: "Approve this verification?" }),
  ).toHaveFocus();
  expect(approve).not.toHaveBeenCalled();
  fireEvent.click(button("Cancel"));
  expect(button("Approve verification")).toHaveFocus();

  fireEvent.click(button("Approve verification"));
  fireEvent.click(button("Confirm approval"));
  expect(button("Approving…")).toHaveAttribute("aria-disabled", "true");
  expect(button("Cancel")).toBeDisabled();
  fireEvent.click(button("Approving…"));
  expect(approve).toHaveBeenCalledTimes(1);
  expect(approve).toHaveBeenCalledWith(props.providerId, props.submittedAt);

  await act(async () => {
    finish({ success: true });
  });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Verification approved.",
  );
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("offers a reload instead of approval when a document is unavailable and permits document feedback", async () => {
  reject.mockResolvedValue({ success: true });
  render(<VerificationActions {...props} canApprove={false} />);

  expect(button("Approve verification")).toBeDisabled();
  expect(
    screen.getByRole("link", { name: "Reload documents" }),
  ).toHaveAttribute("href", props.reloadHref);
  fireEvent.click(button("Request corrections"));
  expect(screen.getByRole("textbox", { name: "General reason" })).toHaveFocus();
  fireEvent.click(screen.getByText("Add document feedback", { exact: true }));
  fireEvent.change(screen.getByRole("textbox", { name: "National ID" }), {
    target: { value: "  Upload a clearer photo.  " },
  });
  fireEvent.click(button("Send corrections"));

  expect(await screen.findByRole("status")).toHaveTextContent(
    "Corrections requested.",
  );
  expect(reject).toHaveBeenCalledWith(props.providerId, props.submittedAt, {
    "id-document": "Upload a clearer photo.",
  });
  expect(approve).not.toHaveBeenCalled();
});

it("validates reasons and preserves feedback when saving fails", async () => {
  reject.mockRejectedValueOnce(new Error("Connection unavailable"));
  render(<VerificationActions {...props} canApprove />);
  fireEvent.click(button("Request corrections"));
  const general = screen.getByRole("textbox", { name: "General reason" });

  fireEvent.change(general, { target: { value: "    " } });
  fireEvent.click(button("Send corrections"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter at least one reason",
  );
  expect(reject).not.toHaveBeenCalled();

  fireEvent.change(general, { target: { value: "x".repeat(1_001) } });
  fireEvent.click(button("Send corrections"));
  expect(screen.getByRole("alert")).toHaveTextContent(
    "1,000 characters or fewer",
  );
  expect(reject).not.toHaveBeenCalled();

  fireEvent.change(general, {
    target: { value: "Resubmit both files in focus." },
  });
  fireEvent.click(button("Send corrections"));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "We couldn’t save this decision",
  );
  expect(general).toHaveValue("Resubmit both files in focus.");
  expect(button("Send corrections")).toBeEnabled();
  expect(refresh).not.toHaveBeenCalled();
});
