/** @jest-environment jsdom */
import { render, screen } from "@testing-library/react";
import { SearchFilters } from "../SearchFilters";

const mockPush = jest.fn();
const mockSearchParams = jest.fn();

jest.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => mockSearchParams(),
}));

jest.mock("@/lib/analytics/use-analytics", () => ({
  trackMarketplaceSignal: jest.fn(),
}));

function renderFilters(query: string) {
  mockSearchParams.mockReturnValue(new URLSearchParams(query));
  return render(<SearchFilters />);
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("SearchFilters bedroom limits", () => {
  it("shows a valid six-bedroom journey range without inventing another value", () => {
    renderFilters("bedroomsMin=6&bedroomsMax=6");
    expect(screen.getByLabelText("Bedrooms", { selector: "select" })).toHaveValue("custom");
    expect(
      screen.getByRole("button", { name: "Remove filter 6–6 bedrooms" }),
    ).toBeInTheDocument();
  });

  it("does not render excessive journey values as custom filters", () => {
    renderFilters("bedroomsMin=7&bedroomsMax=10000");
    expect(screen.getByLabelText("Bedrooms", { selector: "select" })).toHaveValue("");
    expect(screen.queryByText(/10000/)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Remove filter .*bedrooms/ }),
    ).not.toBeInTheDocument();
  });

  it("supports exact and legacy six-bedroom URLs", () => {
    const exact = renderFilters("bedrooms=6");
    expect(screen.getByLabelText("Bedrooms", { selector: "select" })).toHaveValue("exact");
    expect(
      screen.getByRole("button", { name: "Remove filter Exactly 6" }),
    ).toBeInTheDocument();
    exact.unmount();

    renderFilters("beds=6");
    expect(screen.getByLabelText("Bedrooms", { selector: "select" })).toHaveValue("6");
    expect(
      screen.getByRole("button", { name: "Remove filter 6 bedrooms" }),
    ).toBeInTheDocument();
  });
});
