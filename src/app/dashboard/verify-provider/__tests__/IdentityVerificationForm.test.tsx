import { act, fireEvent, render, screen } from "@testing-library/react";
import { IdentityVerificationForm } from "../IdentityVerificationForm";

const uploadDocument = jest.fn();
const discardDocument = jest.fn();
const submitDocuments = jest.fn();
const refresh = jest.fn();

jest.mock("../actions", () => ({
  uploadVerificationDocument: (...args: unknown[]) => uploadDocument(...args),
  discardVerificationDocument: (...args: unknown[]) => discardDocument(...args),
  completeIdentityVerification: (...args: unknown[]) =>
    submitDocuments(...args),
}));
jest.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

const bookingId = "9a219398-0541-4b63-9d1d-e0fdef4630ad";

function renderForm() {
  const { container } = render(
    <IdentityVerificationForm
      providerType="individual"
      providerId="provider"
      userId="owner"
      bookingId={bookingId}
    />,
  );
  return {
    idFile: container.querySelector("#national_id") as HTMLInputElement,
    selfieFile: container.querySelector("#selfie_with_id") as HTMLInputElement,
  };
}

function chooseFile(input: HTMLInputElement, name: string, type = "image/png") {
  fireEvent.change(input, {
    target: { files: [new File(["sample"], name, { type })] },
  });
}

beforeEach(() => {
  jest.resetAllMocks();
});

it("accepts matching document types and submits their IDs with the booking", async () => {
  uploadDocument
    .mockResolvedValueOnce({ success: true, documentId: "id-document" })
    .mockResolvedValueOnce({ success: true, documentId: "selfie-document" });
  submitDocuments.mockResolvedValue({ success: true });
  const { idFile, selfieFile } = renderForm();
  expect(idFile.accept).toContain("application/pdf");
  expect(selfieFile.accept).not.toContain("application/pdf");

  chooseFile(idFile, "national-id.pdf", "application/pdf");
  await screen.findByText("national-id.pdf");
  chooseFile(selfieFile, "portrait.png");
  await screen.findByText("portrait.png");
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Submit for Review" }));
  });

  expect(submitDocuments).toHaveBeenCalledWith(
    "provider",
    ["id-document", "selfie-document"],
    "owner",
    bookingId,
  );
  expect(refresh).toHaveBeenCalledTimes(1);
});

it("retains the original document if replacement upload fails", async () => {
  uploadDocument
    .mockResolvedValueOnce({ success: true, documentId: "original" })
    .mockResolvedValueOnce({ success: false, error: "Upload failed" });
  const { idFile } = renderForm();

  chooseFile(idFile, "original.png");
  await screen.findByText("original.png");
  chooseFile(idFile, "replacement.png");

  expect(await screen.findByRole("alert")).toHaveTextContent("Upload failed");
  expect(screen.getByText("original.png")).toBeVisible();
  expect(discardDocument).not.toHaveBeenCalled();
});

it("retains the name and draft ID if removing a document fails", async () => {
  uploadDocument.mockResolvedValue({ success: true, documentId: "original" });
  discardDocument.mockResolvedValue({
    success: false,
    error: "Removal failed",
  });
  const { idFile } = renderForm();

  chooseFile(idFile, "original.png");
  await screen.findByText("original.png");
  fireEvent.click(screen.getByRole("button", { name: "Remove National ID" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("Removal failed");
  expect(screen.getByText("original.png")).toBeVisible();
  expect(discardDocument).toHaveBeenCalledWith("provider", "original", "owner");
});
