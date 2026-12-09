/**
 * The contact gate.
 *
 * The point of these tests is the first block: the rendered card must not
 * contain the landlord's full number anywhere before the enquirer has given
 * their details. A card that shipped the number and hid four digits with CSS
 * would look identical in a screenshot and be no gate at all, so the assertion
 * is made against the whole container's HTML, not against what is visible.
 */

import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { ListingLandlord } from "@/components/listings/ListingLandlord";
import type { LandlordInfo } from "@/lib/listings/types";

const LANDLORD: LandlordInfo = {
  id: "11111111-1111-1111-1111-111111111111",
  full_name: "Priya Shah",
  avatar_url: null,
  is_verified: true,
  phone_mask: "+254 742 42••••",
  other_listings: 3,
};

const LISTING_ID = "22222222-2222-2222-2222-222222222222";
const FULL_NUMBER = "+254742421234";

function renderCard(landlord: LandlordInfo | undefined = LANDLORD) {
  return render(<ListingLandlord landlord={landlord} listingId={LISTING_ID} />);
}

function mockReveal(body: Record<string, unknown>, ok = true) {
  const fetchMock = jest.fn().mockResolvedValue({
    ok,
    json: async () => body,
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return fetchMock;
}

afterEach(() => {
  jest.restoreAllMocks();
  delete (global as { fetch?: unknown }).fetch;
});

describe("the number is not in the page before the gate", () => {
  it("renders no part of the full number", () => {
    const { container } = renderCard();
    expect(container.innerHTML).not.toContain(FULL_NUMBER);
    expect(container.innerHTML).not.toContain("421234");
    expect(container.innerHTML).not.toContain("1234");
  });

  it("shows the mask the server sent, unchanged", () => {
    renderCard();
    expect(screen.getByText("+254 742 42••••")).toBeInTheDocument();
  });

  it("offers no tel: or wa.me link until the gate is passed", () => {
    const { container } = renderCard();
    expect(container.querySelector('a[href^="tel:"]')).toBeNull();
    expect(container.querySelector('a[href*="wa.me"]')).toBeNull();
  });
});

describe("the gate", () => {
  it("asks for a name and a phone before it will send anything", () => {
    const fetchMock = mockReveal({});
    renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));
    expect(screen.getByLabelText("Your name")).toBeInTheDocument();
    expect(screen.getByLabelText("Your phone")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses an empty name", () => {
    const fetchMock = mockReveal({});
    renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));
    fireEvent.change(screen.getByLabelText("Your phone"), {
      target: { value: "0712345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));

    expect(screen.getByRole("alert")).toHaveTextContent("enter your name");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses a number that is not a Kenyan mobile", () => {
    const fetchMock = mockReveal({});
    renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Wanjiku" },
    });
    fireEvent.change(screen.getByLabelText("Your phone"), {
      target: { value: "12345" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));

    expect(screen.getByRole("alert")).toHaveTextContent("Kenyan mobile number");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("records the lead and asks for the reveal in one request", async () => {
    const fetchMock = mockReveal({
      success: true,
      landlord_phone: FULL_NUMBER,
      landlord_whatsapp: "https://wa.me/254742421234",
    });
    renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Wanjiku" },
    });
    fireEvent.change(screen.getByLabelText("Your phone"), {
      target: { value: "0712 345 678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));

    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/inquiries");
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({
      listing_id: LISTING_ID,
      landlord_id: LANDLORD.id,
      name: "Wanjiku",
      reveal_contact: true,
      source: "listing_page",
    });
    // Normalised before it leaves the browser, so the rate limiter on the
    // server compares the same string however the person typed it.
    expect(sent.phone).toBe("+254712345678");
  });

  it("shows the number and the WhatsApp link once the gate is passed", async () => {
    mockReveal({
      success: true,
      landlord_phone: FULL_NUMBER,
      landlord_whatsapp: "https://wa.me/254742421234",
    });
    const { container } = renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Wanjiku" },
    });
    fireEvent.change(screen.getByLabelText("Your phone"), {
      target: { value: "0712345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));

    await waitFor(() =>
      expect(
        container.querySelector(`a[href="tel:${FULL_NUMBER}"]`),
      ).not.toBeNull(),
    );
    expect(
      container.querySelector('a[href="https://wa.me/254742421234"]'),
    ).not.toBeNull();
  });

  it("says so when the landlord turns out to have no number", async () => {
    mockReveal({ success: true, landlord_phone: null });
    renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Wanjiku" },
    });
    fireEvent.change(screen.getByLabelText("Your phone"), {
      target: { value: "0712345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent("no number on file"),
    );
  });

  it("surfaces the server's own error", async () => {
    mockReveal({ error: "You cannot inquire on your own listing" }, false);
    renderCard();

    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));
    fireEvent.change(screen.getByLabelText("Your name"), {
      target: { value: "Wanjiku" },
    });
    fireEvent.change(screen.getByLabelText("Your phone"), {
      target: { value: "0712345678" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Show contact" }));

    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "cannot inquire on your own listing",
      ),
    );
  });
});

describe("the rest of the card", () => {
  it("masks the landlord's name", () => {
    renderCard();
    expect(
      screen.getByRole("heading", { name: "Priya S." }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Priya Shah")).toBeNull();
  });

  it("links to the landlord's other homes, counted", () => {
    renderCard();
    const link = screen.getByRole("link", {
      name: /3 other homes from this landlord/,
    });
    expect(link).toHaveAttribute("href", `/landlords/${LANDLORD.id}`);
  });

  it("says home, not homes, for one", () => {
    renderCard({ ...LANDLORD, other_listings: 1 });
    expect(
      screen.getByRole("link", { name: /1 other home from this landlord/ }),
    ).toBeInTheDocument();
  });

  it("draws no link when this is the landlord's only home", () => {
    renderCard({ ...LANDLORD, other_listings: 0 });
    expect(screen.queryByRole("link", { name: /other home/ })).toBeNull();
  });

  it("drops the reveal panel entirely when there is no number on file", () => {
    renderCard({ ...LANDLORD, phone_mask: null });
    expect(screen.queryByRole("button", { name: "Show contact" })).toBeNull();
    expect(screen.queryByText(/tap to reveal/i)).toBeNull();
    expect(
      screen.getByText(/takes enquiries through Mitasafi/),
    ).toBeInTheDocument();
  });

  it("carries the no-spam line and the common question", () => {
    renderCard();
    expect(
      screen.getByText(
        "No spam. We only use your details to help with this enquiry.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "How do I contact the landlord?" }),
    ).toBeInTheDocument();
  });

  it("shows the verified line only for a verified landlord", () => {
    renderCard();
    expect(screen.getByText("Verified landlord")).toBeInTheDocument();

    renderCard({ ...LANDLORD, is_verified: false });
    expect(screen.getAllByText("Verified landlord")).toHaveLength(1);
  });
});
