import React from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { WizardProvider } from "../context";
import { Step1PropertyType } from "../steps/Step1PropertyType";
import { SalePricing } from "../steps/SalePricing";
import { SaleReview } from "../steps/SaleReview";
import { LandDetails } from "../steps/LandDetails";
import { LandAmenities } from "../steps/LandAmenities";

describe("landlord sale and land steps", () => {
  it("switches to sale intent and only offers supported property types", () => {
    render(
      <WizardProvider>
        <Step1PropertyType />
      </WizardProvider>,
    );

    const sale = screen.getByRole("button", { name: /For sale/ });
    fireEvent.click(sale);

    expect(sale).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: /Land/ })).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Bedsitter/ }),
    ).not.toBeInTheDocument();

    const land = screen.getByRole("button", { name: /Land/ });
    fireEvent.click(land);
    expect(land).toHaveAttribute("aria-pressed", "true");
  });

  it("formats a whole-KES sale price and rejects a fractional price", async () => {
    render(
      <WizardProvider
        initialStep={6}
        initialData={
          { intent: "sale", propertyType: "house", salePrice: null } as never
        }
      >
        <SalePricing />
      </WizardProvider>,
    );

    const input = screen.getByLabelText(/Price \(KES\)/);
    fireEvent.change(input, { target: { value: "8,500,000" } });
    expect(input).toHaveValue("8,500,000");
    expect(
      screen.getByText(/Buyers will see KSh 8,500,000/),
    ).toBeInTheDocument();

    fireEvent.change(input, { target: { value: "1.5" } });
    expect(
      await screen.findByText(/valid whole sale price/i),
    ).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
  });

  it("collects plot size without rendering bedroom or bathroom fields", () => {
    render(
      <WizardProvider
        initialStep={3}
        initialData={
          { intent: "sale", propertyType: "land", sizeSqft: null } as never
        }
      >
        <LandDetails />
      </WizardProvider>,
    );

    expect(screen.queryByLabelText(/Bedrooms/)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Bathrooms/)).not.toBeInTheDocument();
    const size = screen.getByLabelText(/Size \(optional\)/);
    fireEvent.change(size, { target: { value: "6000" } });
    expect(size).toHaveValue(6000);
  });

  it("toggles land features without applying rental amenities", () => {
    render(
      <WizardProvider
        initialStep={4}
        initialData={
          {
            intent: "sale",
            propertyType: "land",
            amenities: ["road_access"],
          } as never
        }
      >
        <LandAmenities />
      </WizardProvider>,
    );

    const road = screen.getByRole("button", { name: "Road access" });
    const fenced = screen.getByRole("button", { name: "Fenced" });
    expect(road).toHaveAttribute("aria-pressed", "true");

    fireEvent.click(fenced);
    expect(fenced).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(road);
    expect(road).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByRole("button", { name: /Gym/ })).not.toBeInTheDocument();
  });

  it("generates buyer wording and shows the sale price in review", async () => {
    render(
      <WizardProvider
        initialStep={7}
        initialData={
          {
            intent: "sale",
            propertyType: "house",
            bedrooms: 2,
            bathrooms: 2,
            area: "kilimani",
            salePrice: 8_500_000,
            title: "",
            description: "",
            photos: [],
          } as never
        }
      >
        <SaleReview />
      </WizardProvider>,
    );

    expect(
      await screen.findByDisplayValue(/2BR House for sale in Kilimani/),
    ).toBeInTheDocument();
    expect(screen.getByText("KSh 8,500,000")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Generate description" }));
    const description = screen.getByLabelText(/Description/) as HTMLTextAreaElement;
    expect(description.value.length).toBeGreaterThanOrEqual(50);
    expect(description.value).toMatch(/MitaSafi team/);
    expect(description.value).toMatch(/purchase process/);
  });
});
