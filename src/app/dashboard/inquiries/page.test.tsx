import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import InquiriesPage from "./page";

let mockSearch = new URLSearchParams();
jest.mock("next/navigation", () => ({ useSearchParams: () => mockSearch }));
jest.mock("@/hooks/useRealtimeInquiries", () => ({
  useRealtimeInquiries: () => ({ isConnected: true, resetCount: () => undefined }),
}));

const exact = "be929b2a-3de9-4fc9-a84f-d5f8575e4cef";
const recent = "e2b77217-7105-4b51-9871-50cc1319cbd4";
const endpoint = "/api/landlord/inquiries";
const lead = {
  id: exact,
  listing_id: "e4d91839-12bd-444b-b25d-ba85438f0ca4",
  listing_title: "Acacia studio",
  listing_area: "Kilimani",
  name: "Older Lead",
  email: "older@example.test",
  phone: "+254712345678",
  message: "Is the studio available to view?",
  request_viewing: true,
  preferred_viewing_time: "morning",
  preferred_viewing_day: "weekend",
  status: "new",
  landlord_notes: null,
  source: "listing_page",
  created_at: "2026-12-13T08:00:00Z",
};
const fetchMock = jest.fn();
const originalFetch = globalThis.fetch;
const originalShow = HTMLDialogElement.prototype.showModal;
const originalClose = HTMLDialogElement.prototype.close;

beforeAll(() => {
  globalThis.fetch = fetchMock;
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute("open");
  };
});
afterAll(() => {
  globalThis.fetch = originalFetch;
  HTMLDialogElement.prototype.showModal = originalShow;
  HTMLDialogElement.prototype.close = originalClose;
});
beforeEach(() => {
  mockSearch = new URLSearchParams();
  fetchMock.mockReset();
});

function response(status: number, body: unknown) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function serveInbox(
  exactResponse: () => ReturnType<typeof response> = () => response(200, { inquiry: lead }),
  writeStatus = 200,
) {
  fetchMock.mockImplementation(async (url, init) => {
    if (init?.method === "PATCH") return response(writeStatus, { success: writeStatus === 200 });
    if (url === endpoint) return response(200, {
      inquiries: [{ ...lead, id: recent, name: "Recent Lead", status: "viewed", phone: "0712 345 679" }],
    });
    if (url === `${endpoint}/${exact}`) return exactResponse();
    throw new Error("Unexpected request");
  });
}

test("opens an older linked inquiry outside the inbox list without marking it viewed", async () => {
  mockSearch.set("highlight", exact.toUpperCase());
  serveInbox();
  render(<InquiriesPage />);
  const detail = await screen.findByRole("dialog", { name: "Inquiry details" });
  expect(within(detail).getByText("Older Lead")).toBeVisible();
  expect(within(detail).getByText("Is the studio available to view?")).toBeVisible();
  expect(within(detail).getByText("New")).toBeVisible();
  expect(within(detail).getByRole("link", { name: "+254712345678" })).toHaveAttribute("href", "tel:+254712345678");
  expect(within(detail).getByRole("link", { name: "WhatsApp" })).toHaveAttribute(
    "href",
    expect.stringMatching(/^https:\/\/wa\.me\/254712345678\?text=/),
  );
  expect(within(detail).getByRole("button", { name: "Mark viewing arranged" })).toHaveAccessibleDescription(
    "Arrange the viewing directly with the inquirer, then record it here.",
  );
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PATCH")).toBe(false);
  expect(fetchMock).toHaveBeenCalledWith(
    `${endpoint}/${exact}`,
    expect.objectContaining({ cache: "no-store" }),
  );

  fireEvent.click(within(detail).getByRole("button", { name: "Mark viewing arranged" }));
  await waitFor(() => expect(within(detail).getByText("Viewing arranged")).toBeVisible());
  expect(fetchMock).toHaveBeenCalledWith(
    `${endpoint}/${exact}`,
    expect.objectContaining({ method: "PATCH", body: '{"status":"viewing_scheduled"}' }),
  );
  fireEvent.click(within(detail).getByRole("button", { name: "Close inquiry" }));
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("heading", { name: /^Inquiries$/ })).toHaveFocus();
  expect(screen.getByRole("link", { name: "WhatsApp" })).toHaveAttribute("href", "https://wa.me/254712345679");
});

test.each(["invalid", "duplicate"])("leaves the inbox usable with a %s reference", async (scenario) => {
  mockSearch.set("highlight", scenario === "invalid" ? "unknown" : exact);
  if (scenario === "duplicate") mockSearch.append("highlight", exact);
  serveInbox();
  render(<InquiriesPage />);
  expect(await screen.findByRole("alert")).toHaveTextContent("You can still browse your inquiries");
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Open inquiry from Recent Lead" })).toBeEnabled();
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([endpoint]);
});

test("ignores private-looking unsolicited fields in an unauthorized response", async () => {
  mockSearch.set("highlight", exact);
  serveInbox(() => response(404, { inquiry: lead }));
  render(<InquiriesPage />);
  expect(await screen.findByRole("alert")).toBeVisible();
  expect(screen.queryByText("Older Lead")).not.toBeInTheDocument();
  expect(screen.queryByText("Is the studio available to view?")).not.toBeInTheDocument();
  expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
});

test("retries that exact reference after a temporary failure", async () => {
  mockSearch.set("highlight", exact);
  const exactResponse = jest.fn()
    .mockReturnValueOnce(response(503, {}))
    .mockReturnValueOnce(response(200, { inquiry: lead }));
  serveInbox(exactResponse);
  render(<InquiriesPage />);
  fireEvent.click(await screen.findByRole("button", { name: "Try inquiry link again" }));
  expect(within(await screen.findByRole("dialog")).getByText("Older Lead")).toBeVisible();
  expect(exactResponse).toHaveBeenCalledTimes(2);
});

test("preserves the recorded status if the explicit owner update finds no matching row", async () => {
  mockSearch.set("highlight", exact);
  serveInbox(undefined, 404);
  render(<InquiriesPage />);
  const detail = within(await screen.findByRole("dialog"));
  fireEvent.click(detail.getByRole("button", { name: "Mark viewing arranged" }));
  expect(await detail.findByRole("alert")).toHaveTextContent("The inquiry status couldn’t be updated.");
  expect(detail.getByText("New")).toBeVisible();
  expect(detail.queryByText(/^Viewing arranged$/)).not.toBeInTheDocument();
});
