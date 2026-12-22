/**
 * @jest-environment jsdom
 */

import { render, screen } from "@testing-library/react";
import { HomeHero } from "../HomeHero";

jest.mock("next/image", () => {
  const React = require("react");
  return {
    __esModule: true,
    default: ({ src, alt }: { src: string; alt: string }) =>
      React.createElement("img", { src, alt }),
  };
});

jest.mock("../HomeSearch", () => {
  const React = require("react");
  return {
    HomeSearch: () => React.createElement("div", { "data-testid": "home-search" }),
  };
});

const props = {
  areas: [],
  types: [],
  imageSrc: "/hero.webp",
};

describe("HomeHero", () => {
  it("makes Find My Home the primary guided journey", () => {
    render(<HomeHero {...props} />);

    expect(
      screen.getByRole("heading", {
        level: 1,
        name: "A clearer way to find a home in Kenya.",
      })
    ).toBeInTheDocument();

    const primaryCta = screen.getByRole("link", { name: "Find My Home" });
    expect(primaryCta).toHaveAttribute("href", "/find-my-home");
    expect(primaryCta).toHaveTextContent("Guided rent or buy search");
  });

  it("keeps self-service search and marketplace links available", () => {
    render(<HomeHero {...props} />);

    expect(screen.getByRole("link", { name: "Browse rentals" })).toHaveAttribute(
      "href",
      "/properties?residential=1"
    );
    expect(screen.getByTestId("home-search")).toBeInTheDocument();
    expect(
      screen.getByText("Or search the marketplace yourself")
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /Browse all home services/ })
    ).toHaveAttribute("href", "/services/browse");
    expect(
      screen.getByRole("img", { name: /sunlit apartment with a balcony/i })
    ).toHaveAttribute("src", "/hero.webp");
  });
});
