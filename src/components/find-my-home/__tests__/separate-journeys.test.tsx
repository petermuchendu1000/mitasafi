import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { HomeJourneyCriteria } from "@/lib/find-my-home/criteria";
import { RentHomeJourney } from "../RentHomeJourney";
import { BuyHomeJourney } from "../BuyHomeJourney";
import { RentSearchLeadForm } from "../RentSearchLeadForm";
import { BuySearchLeadForm } from "../BuySearchLeadForm";

jest.mock("@/components/browse/SaveSearchButton", () => {
  const React = require("react");
  return {
    SaveSearchButton: ({ buttonText }: { buttonText: string }) =>
      React.createElement("button", { type: "button" }, buttonText),
  };
});

const validRent: HomeJourneyCriteria = {
  intent: "rent",
  rentalOption: "apartment",
  propertyType: "apartment",
  location: "nairobi",
  area: "Kilimani",
  priceMin: 20_000,
  priceMax: 50_000,
  bedroomsMin: 1,
  bedroomsMax: 2,
  timeline: "1-3-months",
  verifiedOnly: true,
  availableNow: true,
  hasTour: false,
};

const validBuy: HomeJourneyCriteria = {
  ...validRent,
  intent: "sale",
  rentalOption: "",
  propertyType: "house",
  priceMin: 8_000_000,
  priceMax: 12_000_000,
  bedroomsMin: 3,
  bedroomsMax: 4,
  availableNow: false,
};

const originalFetch = global.fetch;
const originalScrollTo = window.scrollTo;
const scrollTo = jest.fn();

beforeEach(() => {
  window.scrollTo = scrollTo;
});

afterEach(() => {
  global.fetch = originalFetch;
  jest.clearAllMocks();
});

afterAll(() => {
  window.scrollTo = originalScrollTo;
});

function chooseTown(label: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value: "nairobi" } });
}

describe("separate rental and buying journeys", () => {
  it("starts Rent with logical rental choices and no buying step", () => {
    render(<RentHomeJourney />);
    expect(screen.getByRole("heading", { name: "What do you want to rent?" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Single room/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Bedsitter" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Studio" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "1-bedroom home" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "2-bedroom home" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "3-bedroom home" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Apartment" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Airbnb \/ short stay/ })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Land" })).not.toBeInTheDocument();
  });

  it("starts Buy with purchase property choices and no rental intent step", () => {
    render(<BuyHomeJourney />);
    expect(screen.getByRole("heading", { name: "What do you want to buy?" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "House" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Land" })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: "Bedsitter" })).not.toBeInTheDocument();
  });

  it("uses short headings and monthly rent labels in the Rent budget step", () => {
    render(<RentHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: "Apartment" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Where do you want to rent?" })).toBeInTheDocument();
    chooseTown("Rental town");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Monthly budget" })).toBeInTheDocument();
    expect(screen.getByLabelText("Minimum rent (KES)")).toBeInTheDocument();
    expect(screen.getByLabelText("Maximum rent (KES)")).toBeInTheDocument();
    expect(screen.queryByLabelText(/purchase price/i)).not.toBeInTheDocument();
  });

  it("uses one-off purchase price labels in the Buy budget step", () => {
    render(<BuyHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: "House" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Where do you want to buy?" })).toBeInTheDocument();
    chooseTown("Purchase town");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Purchase budget" })).toBeInTheDocument();
    expect(screen.getByLabelText("Minimum price (KES)")).toBeInTheDocument();
    expect(screen.getByLabelText("Maximum price (KES)")).toBeInTheDocument();
    expect(screen.queryByLabelText(/monthly rent/i)).not.toBeInTheDocument();
  });

  it("shows plot preferences without bedroom or bathroom inputs for land", () => {
    render(<BuyHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: "Land" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    chooseTown("Purchase town");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Plot preferences" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/bedrooms/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/bathrooms/i)).not.toBeInTheDocument();
  });

  it("has distinct rental review actions and request form", () => {
    render(<RentHomeJourney initialCriteria={validRent} />);
    expect(screen.getByRole("heading", { name: "Review your search" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /See matching rentals/ })).toHaveAttribute("href", expect.stringContaining("intent=rent"));
    expect(screen.getByRole("button", { name: "Get rental alerts" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Rental search request" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send my rental request" })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Purchase search request" })).not.toBeInTheDocument();
  });

  it("has distinct purchase review actions and request form", () => {
    render(<BuyHomeJourney initialCriteria={validBuy} />);
    expect(screen.getByRole("heading", { name: "Review your search" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /See homes and land for sale/ })).toHaveAttribute("href", expect.stringContaining("intent=sale"));
    expect(screen.getByRole("button", { name: "Get property sale alerts" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Purchase search request" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send my buying request" })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Rental search request" })).not.toBeInTheDocument();
  });
});

describe("rental choice logic", () => {
  it("sets real bedroom filters for a bedroom-led choice", () => {
    render(<RentHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: "2-bedroom home" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    chooseTown("Rental town");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByLabelText("Minimum bedrooms")).toHaveValue(2);
    expect(screen.getByLabelText("Maximum bedrooms")).toHaveValue(2);
  });

  it("keeps Single room and short stay team-assisted instead of silently mapping them to apartments", () => {
    for (const rentalOption of ["single_room", "short_stay"]) {
      const criteria: HomeJourneyCriteria = {
        ...validRent,
        rentalOption,
        propertyType: "",
        bedroomsMin: null,
        bedroomsMax: null,
      };
      const view = render(<RentHomeJourney initialCriteria={criteria} />);
      expect(screen.getByText("Team-assisted search")).toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /See matching rentals/ })).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Get rental alerts" })).not.toBeInTheDocument();
      expect(screen.getByRole("form", { name: "Rental search request" })).toBeInTheDocument();
      view.unmount();
    }
  });
});

describe("neighbourhood, budget and bedroom inputs", () => {
  it("shows typed suggestions and supports dropdown and keyboard selection", () => {
    render(<RentHomeJourney initialCriteria={{ ...validRent, area: "" }} />);
    fireEvent.click(screen.getByRole("button", { name: "Back to timing" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    const input = screen.getByLabelText(/Rental neighbourhood/);
    fireEvent.change(input, { target: { value: "Kile" } });
    fireEvent.click(screen.getByRole("option", { name: "Kileleshwa" }));
    expect(input).toHaveValue("Kileleshwa");
    fireEvent.change(input, { target: { value: "Kile" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(input).toHaveValue("Kileleshwa");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("accepts an arbitrary typed neighbourhood and trims it before continuing", () => {
    render(<RentHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: "Apartment" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    chooseTown("Rental town");
    fireEvent.change(screen.getByLabelText(/Rental neighbourhood/), {
      target: { value: "  My custom estate  " },
    });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Monthly budget" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText(/Rental neighbourhood/)).toHaveValue("My custom estate");
  });

  it("formats budget input with commas as the user types", () => {
    render(<RentHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: "Apartment" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    chooseTown("Rental town");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const input = screen.getByLabelText("Minimum rent (KES)");
    fireEvent.change(input, { target: { value: "10000" } });
    expect(input).toHaveValue("10,000");
    fireEvent.change(input, { target: { value: "12,500" } });
    expect(input).toHaveValue("12,500");
  });

  it("clamps bedroom input to 6 instead of accepting 10000", () => {
    render(<RentHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: "Apartment" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    chooseTown("Rental town");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    const input = screen.getByLabelText("Minimum bedrooms");
    fireEvent.change(input, { target: { value: "10000" } });
    expect(input).toHaveValue(6);
    expect(input).toHaveAttribute("max", "6");
  });
});

describe("step heading focus and scrolling", () => {
  it("does not scroll on mount, then focuses and scrolls the new step into view", () => {
    render(<RentHomeJourney />);
    expect(scrollTo).not.toHaveBeenCalled();
    const heading = screen.getByRole("heading", { name: "What do you want to rent?" });
    const focus = jest.spyOn(heading, "focus");
    fireEvent.click(screen.getByRole("radio", { name: "Apartment" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(focus).toHaveBeenCalledWith({ preventScroll: true });
    expect(screen.getByRole("heading", { name: "Where do you want to rent?" })).toHaveFocus();
    expect(scrollTo).toHaveBeenCalledTimes(1);
    expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
    fireEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("heading", { name: "What do you want to rent?" })).toHaveFocus();
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
});

describe("separate search lead payloads", () => {
  it("submits only rental intent from the rental form", async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ reference: "rent-lead" }),
    } as unknown as Response);
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<RentSearchLeadForm criteria={validRent} />);
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Faith Susan" } });
    fireEvent.change(screen.getByLabelText("Email address"), { target: { value: "faith@example.com" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my rental request" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const payload = JSON.parse(String(request.body));
    expect(payload).toMatchObject({
      lead_type: "search",
      intent: "rent",
      listing_id: null,
      criteria: { intent: "rent", propertyType: "apartment" },
    });
    expect(payload.criteria.purchaseHelp).toBeUndefined();
    expect(await screen.findByText("Your rental request is with the MitaSafi team")).toBeInTheDocument();
  });

  it("submits sale intent and the selected buying help from the buying form", async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ reference: "buy-lead" }),
    } as unknown as Response);
    global.fetch = fetchMock as unknown as typeof fetch;
    render(<BuySearchLeadForm criteria={validBuy} />);
    fireEvent.change(screen.getByLabelText("Your name"), { target: { value: "Faith Susan" } });
    fireEvent.change(screen.getByLabelText("Phone number"), { target: { value: "+254712345678" } });
    fireEvent.change(screen.getByLabelText("What do you need help with?"), { target: { value: "documents" } });
    fireEvent.click(screen.getByRole("button", { name: "Send my buying request" }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [, request] = fetchMock.mock.calls[0] as [string, RequestInit];
    const payload = JSON.parse(String(request.body));
    expect(payload).toMatchObject({
      lead_type: "search",
      intent: "sale",
      listing_id: null,
      criteria: { intent: "sale", propertyType: "house", purchaseHelp: "documents" },
    });
    expect(await screen.findByText("Your buying request is with the MitaSafi team")).toBeInTheDocument();
  });
});
