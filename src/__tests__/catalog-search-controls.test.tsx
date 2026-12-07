import { fireEvent, render, screen } from "@testing-library/react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  WizardProvider,
  useWizard,
} from "@/app/dashboard/provider/services/new/context";
import { Step2Services } from "@/app/dashboard/provider/services/new/steps/Step2Services";
import { ServiceSearchAutocomplete } from "@/components/services/ServiceSearchAutocomplete";
import {
  getServicesByCategoryIds,
  type ServiceWithCategory,
} from "@/lib/data/services";

jest.mock("next/navigation", () => ({
  useRouter: jest.fn(),
  useSearchParams: jest.fn(),
}));
jest.mock("@/lib/analytics/use-analytics", () => ({
  useAnalytics: () => ({ track: jest.fn(), logSearch: jest.fn() }),
}));
jest.mock("@/lib/data/services", () => ({
  getServicesByCategoryIds: jest.fn(),
}));

const serviceId = "4c1bb17c-4c18-4fc1-b912-23aa59cc1037";
const categoryId = "4c1bb17c-4c18-4fc1-b912-23aa59cc1038";
const publishedService: ServiceWithCategory = {
  id: serviceId,
  name: "Water Booster Pump Repair",
  slug: "water-booster-pump-repair",
  description: null,
  keywords: ["pressure pump repair", "booster pump fundi"],
  category_id: categoryId,
  category_name: "Plumbing",
  category_slug: "plumbing",
  subcategory_id: "",
  subcategory_name: "",
  subcategory_slug: "",
  full_path: "plumbing//water-booster-pump-repair",
};

function ServicePickerFixture() {
  const { state, updateFormData } = useWizard();
  if (state.formData.categoryIds.length) return <Step2Services />;
  return (
    <button
      type="button"
      onClick={() => updateFormData({ categoryIds: [categoryId] })}
    >
      Choose Plumbing
    </button>
  );
}

beforeEach(() => jest.resetAllMocks());

it("opens exact provider browse from a catalog suggestion without a stale subcategory", async () => {
  const push = jest.fn();
  jest.mocked(useRouter).mockReturnValue({
    back: jest.fn(),
    forward: jest.fn(),
    refresh: jest.fn(),
    push,
    replace: jest.fn(),
    prefetch: jest.fn(),
  });
  jest
    .mocked(useSearchParams)
    .mockReturnValue(
      new URLSearchParams(
        "category=plumbing&subcategory=drain-cleaning&area=Westlands&page=3",
      ) as ReturnType<typeof useSearchParams>,
    );
  const originalFetch = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({
      suggestions: [
        {
          id: serviceId,
          type: "service",
          name: publishedService.name,
          categorySlug: "plumbing",
        },
      ],
    }),
  });

  try {
    render(
      <ServiceSearchAutocomplete variant="browse" showPopularOnFocus={false} />,
    );
    const input = screen.getByRole("searchbox");
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: "booster pump fundi" } });
    fireEvent.click(
      await screen.findByRole("button", { name: publishedService.name }),
    );

    expect(push).toHaveBeenCalledTimes(1);
    const destination = new URL(push.mock.calls[0][0], "https://example.test");
    expect(destination.pathname).toBe("/services/browse");
    expect(Object.fromEntries(destination.searchParams)).toEqual({
      area: "Westlands",
      category: "plumbing",
      q: publishedService.name,
      service: serviceId,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

it("keeps the provider selector usable with a local alias and preserves the selection when search changes", async () => {
  const otherService = {
    ...publishedService,
    id: "other-service",
    name: "Drain Camera Survey",
    keywords: ["CCTV drain survey"],
  };
  jest
    .mocked(getServicesByCategoryIds)
    .mockResolvedValue({ data: [publishedService, otherService], error: null });
  render(
    <WizardProvider>
      <ServicePickerFixture />
    </WizardProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Choose Plumbing" }));
  const input = await screen.findByRole("searchbox", {
    name: "Search services",
  });

  fireEvent.change(input, { target: { value: "  BOOSTER PUMP FUNDI  " } });
  expect(
    screen.queryByRole("checkbox", { name: otherService.name }),
  ).not.toBeInTheDocument();
  fireEvent.click(
    screen.getByRole("checkbox", { name: publishedService.name }),
  );
  expect(screen.getByRole("status")).toHaveTextContent("1 selected");

  fireEvent.change(input, { target: { value: "no matching work here" } });
  expect(screen.getByText("No services found.")).toBeVisible();
  expect(screen.getByRole("status")).toHaveTextContent("1 selected");

  fireEvent.change(input, { target: { value: "" } });
  expect(
    screen.getByRole("checkbox", { name: publishedService.name }),
  ).toBeChecked();
  expect(
    screen.getByRole("checkbox", { name: otherService.name }),
  ).not.toBeChecked();
});
