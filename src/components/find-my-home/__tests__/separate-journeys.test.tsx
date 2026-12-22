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
  propertyType: "house",
  priceMin: 8_000_000,
  priceMax: 12_000_000,
  bedroomsMin: 3,
  bedroomsMax: 4,
  availableNow: false,
};

const originalFetch = global.fetch;

afterEach(() => {
  global.fetch = originalFetch;
  jest.clearAllMocks();
});

describe("separate rental and buying journeys", () => {
  it("starts Rent with rental property choices and no buying step", () => {
    render(<RentHomeJourney />);
    expect(screen.getByRole("heading", { name: "What type of rental are you looking for?" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Apartment to rent/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Bedsitter to rent/ })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Land to buy/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/rent or buy/i)).not.toBeInTheDocument();
  });

  it("starts Buy with purchase property choices and no rental intent step", () => {
    render(<BuyHomeJourney />);
    expect(screen.getByRole("heading", { name: "What do you want to buy?" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /House to buy/ })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: /Land to buy/ })).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /Bedsitter to rent/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/what are you looking to do/i)).not.toBeInTheDocument();
  });

  it("uses monthly rent labels in the Rent budget step", () => {
    render(<RentHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: /Apartment to rent/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Where do you want to rent?" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Rental town"), { target: { value: "nairobi" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "What monthly rent can you afford?" })).toBeInTheDocument();
    expect(screen.getByLabelText("Minimum monthly rent (optional)")).toBeInTheDocument();
    expect(screen.getByLabelText("Maximum monthly rent (optional)")).toBeInTheDocument();
    expect(screen.queryByLabelText(/purchase price/i)).not.toBeInTheDocument();
  });

  it("uses one-off purchase price labels in the Buy budget step", () => {
    render(<BuyHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: /House to buy/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Where do you want to buy?" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Purchase town"), { target: { value: "nairobi" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "What is your purchase budget?" })).toBeInTheDocument();
    expect(screen.getByLabelText("Minimum purchase price (optional)")).toBeInTheDocument();
    expect(screen.getByLabelText("Maximum purchase price (optional)")).toBeInTheDocument();
    expect(screen.queryByLabelText(/monthly rent/i)).not.toBeInTheDocument();
  });

  it("shows plot preferences without bedroom or bathroom inputs for land", () => {
    render(<BuyHomeJourney />);
    fireEvent.click(screen.getByRole("radio", { name: /Land to buy/ }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.change(screen.getByLabelText("Purchase town"), { target: { value: "nairobi" } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Tell us about your plot preferences" })).toBeInTheDocument();
    expect(screen.queryByLabelText(/bedrooms/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/bathrooms/i)).not.toBeInTheDocument();
  });

  it("has distinct rental review actions and request form", () => {
    render(<RentHomeJourney initialCriteria={validRent} />);
    expect(screen.getByRole("heading", { name: "Review your rental search" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /See matching rentals/ })).toHaveAttribute("href", expect.stringContaining("intent=rent"));
    expect(screen.getByRole("button", { name: "Get rental alerts" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Rental search request" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send my rental request" })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Purchase search request" })).not.toBeInTheDocument();
  });

  it("has distinct purchase review actions and request form", () => {
    render(<BuyHomeJourney initialCriteria={validBuy} />);
    expect(screen.getByRole("heading", { name: "Review your purchase search" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /See homes and land for sale/ })).toHaveAttribute("href", expect.stringContaining("intent=sale"));
    expect(screen.getByRole("button", { name: "Get property sale alerts" })).toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Purchase search request" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Send my buying request" })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Rental search request" })).not.toBeInTheDocument();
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
