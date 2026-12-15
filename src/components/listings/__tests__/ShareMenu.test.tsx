import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { ShareMenu } from "../ShareMenu";

const mockToastSuccess = jest.fn();
const mockTrackOutbound = jest.fn();

jest.mock("@/components/ui/Toast", () => ({
  useToast: () => ({ success: mockToastSuccess }),
}));
jest.mock("@/lib/analytics/journey-browser", () => ({
  trackJourneyOutbound: (channel: string) => mockTrackOutbound(channel),
}));

const listingUrl = "https://fixture.invalid/listings/sample";

function openShareMenu() {
  render(
    <ShareMenu
      listingId="sample"
      listingTitle="Sample listing"
      listingUrl={listingUrl}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Share listing" }));
}

afterEach(() => jest.restoreAllMocks());

it("offers working share actions without asking for an email address", () => {
  openShareMenu();
  expect(screen.getByRole("button", { name: /copy link/i })).toBeVisible();
  expect(screen.getByRole("button", { name: /whatsapp/i })).toBeVisible();
  expect(screen.queryByRole("button", { name: /email to myself/i })).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
});

it("copies the listing link", async () => {
  const originalClipboard = Object.getOwnPropertyDescriptor(
    navigator,
    "clipboard",
  );
  const writeText = jest.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText },
  });
  try {
    openShareMenu();
    fireEvent.click(screen.getByRole("button", { name: /copy link/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(listingUrl));
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /copy link/i })).toBeNull(),
    );
  } finally {
    if (originalClipboard)
      Object.defineProperty(navigator, "clipboard", originalClipboard);
    else Reflect.deleteProperty(navigator, "clipboard");
  }
});

it("opens the listing message in WhatsApp", () => {
  const show = jest.spyOn(window, "open").mockImplementation(() => null);
  openShareMenu();
  fireEvent.click(screen.getByRole("button", { name: /whatsapp/i }));
  const destination = new URL(String(show.mock.calls[0]?.[0]));
  expect(destination.origin).toBe("https://wa.me");
  expect(destination.searchParams.get("text")).toContain(listingUrl);
  expect(mockTrackOutbound).toHaveBeenCalledWith("social");
  // Measured in Chromium: window.open leaves window.opener set on the new
  // page unless noopener is passed, unlike a target="_blank" anchor.
  expect(show.mock.calls[0]?.[2]).toBe("noopener");
});
