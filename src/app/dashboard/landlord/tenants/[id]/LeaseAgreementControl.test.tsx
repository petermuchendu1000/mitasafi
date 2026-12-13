import { fireEvent, render, screen } from "@testing-library/react";
import { LeaseAgreementControl } from "./LeaseAgreementControl";

const leaseId = "52e61973-4fa2-4f9b-9614-2b66c18a1d0c";
const revision = "3275677d-5cf8-41b3-958a-576bcdf00c6c";
const endpoint = `/api/leases/${leaseId}/agreement`;
const originalFetch = global.fetch;
const fetchMock = jest.fn();

beforeEach(() => {
  fetchMock.mockReset();
  global.fetch = fetchMock;
});

afterEach(() => {
  global.fetch = originalFetch;
});

it("waits for the owner to choose and submit the PDF before offering the download", async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ shared: true, revision }) });
  render(<LeaseAgreementControl leaseId={leaseId} agreementRevision={null} />);

  expect(screen.queryByRole("link", { name: "Download shared agreement" })).toBeNull();
  const file = new File(["%PDF-1.7\n"], "lease.pdf", { type: "application/pdf" });
  fireEvent.change(screen.getByLabelText("Share the lease agreement"), { target: { files: [file] } });
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.submit(screen.getByRole("button", { name: "Share PDF" }).closest("form")!);

  expect(await screen.findByRole("status")).toHaveTextContent("Lease agreement shared.");
  expect(fetchMock).toHaveBeenCalledWith(endpoint, {
    method: "POST", headers: { "Content-Type": "application/pdf" }, body: file,
  });
  expect(screen.getByRole("link", { name: "Download shared agreement" })).toHaveAttribute("href", endpoint);
});

it("retains the existing download after a replacement error", async () => {
  fetchMock.mockResolvedValue({
    ok: false, json: async () => ({ error: "Choose a PDF file." }),
  });
  render(<LeaseAgreementControl leaseId={leaseId} agreementRevision={revision} />);

  const file = new File(["image"], "lease.png", { type: "image/png" });
  fireEvent.change(screen.getByLabelText("Replace the lease agreement"), { target: { files: [file] } });
  fireEvent.submit(screen.getByRole("button", { name: "Replace PDF" }).closest("form")!);

  expect(await screen.findByRole("alert")).toHaveTextContent("Choose a PDF file.");
  expect(screen.getByRole("link", { name: "Download shared agreement" })).toHaveAttribute("href", endpoint);
});

it("requires confirmation before stopping private PDF sharing", async () => {
  fetchMock.mockResolvedValue({ ok: true, json: async () => ({ stopped: true }) });
  render(<LeaseAgreementControl leaseId={leaseId} agreementRevision={revision} />);

  fireEvent.click(screen.getByRole("button", { name: "Stop sharing PDF" }));
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Confirm stop sharing" }));

  expect(await screen.findByRole("status")).toHaveTextContent("Private PDF sharing stopped.");
  expect(fetchMock).toHaveBeenCalledWith(endpoint, {
    method: "DELETE", headers: { "If-Match": '"' + revision + '"' },
  });
  expect(screen.queryByRole("link", { name: "Download shared agreement" })).toBeNull();
});

it("keeps a download link after a stale revocation and reports how to refresh", async () => {
  fetchMock.mockResolvedValue({
    ok: false,
    json: async () => ({ error: "The agreement changed. Refresh this page before you stop sharing." }),
  });
  render(<LeaseAgreementControl leaseId={leaseId} agreementRevision={revision} />);

  fireEvent.click(screen.getByRole("button", { name: "Stop sharing PDF" }));
  fireEvent.click(screen.getByRole("button", { name: "Confirm stop sharing" }));

  expect(await screen.findByRole("alert")).toHaveTextContent("The agreement changed.");
  expect(screen.getByRole("link", { name: "Download shared agreement" })).toHaveAttribute("href", endpoint);
});

it("returns keyboard focus to Stop sharing when the owner cancels", () => {
  render(<LeaseAgreementControl leaseId={leaseId} agreementRevision={revision} />);
  const trigger = screen.getByRole("button", { name: "Stop sharing PDF" });

  fireEvent.click(trigger);
  const cancel = screen.getByRole("button", { name: "Cancel" });
  cancel.focus();
  fireEvent.click(cancel);

  expect(trigger).toHaveFocus();
  expect(screen.queryByRole("button", { name: "Confirm stop sharing" })).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});
