/**
 * @jest-environment jsdom
 */

import { render, screen } from "@testing-library/react";
import { getProviderByIdCached } from "@/lib/services/providers";
import { createClient } from "@/lib/supabase/server";
import ServiceDetailPage from "./page";

jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("@/lib/services/providers", () => ({
  getProviderByIdCached: jest.fn(),
}));
jest.mock("@/lib/analytics/use-provider-touch", () => ({
  ProviderTouchView: () => null,
  ProviderContactLink: () => null,
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "" },
}));
jest.mock("@/components/landing/HomeNavbar", () => ({
  HomeNavbar: () => null,
}));
jest.mock("@/components/landing/Footer", () => ({ Footer: () => null }));
jest.mock("@/components/services/ShareButton", () => ({
  ShareButton: () => null,
}));

function offer(id: string, name: string, slug: string, priceType: string) {
  return {
    id,
    service_id: id,
    is_active: true,
    service: { name, slug },
    custom_pricing: { type: priceType, amount: 2500 },
  };
}

async function showOffer(slug: string, priceType: string) {
  jest.mocked(getProviderByIdCached).mockResolvedValue({
    provider: {
      id: "provider",
      user_id: "provider-user",
      business_name: "Nairobi Commercial Laundry",
      services: [
        offer("selected", "Selected laundry offer", slug, priceType),
        offer("related", "Hotel linens", "hospitality-linen-laundry", "fixed"),
      ],
    },
  } as unknown as Awaited<ReturnType<typeof getProviderByIdCached>>);
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser: jest.fn().mockResolvedValue({ data: { user: null } }) },
    from: jest.fn().mockReturnValue({
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      or: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue({ data: [] }),
    }),
  } as unknown as Awaited<ReturnType<typeof createClient>>);

  return render(
    await ServiceDetailPage({
      params: Promise.resolve({ id: "provider", serviceId: "selected" }),
    }),
  );
}

test.each(["fixed", "starting_from"])(
  "quotes a first commercial batch when the provider configured a %s price",
  async (priceType) => {
    const { container } = await showOffer(
      "restaurant-linen-laundry",
      priceType,
    );

    const quoteLinks = screen.getAllByRole("link", { name: "Request a quote" });
    expect(quoteLinks).toHaveLength(2);
    for (const link of quoteLinks) {
      expect(link).toHaveAttribute(
        "href",
        "/services/provider/provider/request?service=selected",
      );
    }
    expect(screen.getAllByText("Quote on request")).toHaveLength(3);
    expect(
      screen.getAllByText(/price and schedule for your first batch/),
    ).toHaveLength(2);
    expect(screen.queryByText(/2,500/)).not.toBeInTheDocument();
    const markup = container.querySelector(
      'script[type="application/ld+json"]',
    );
    expect(JSON.parse(markup?.textContent ?? "{}")).not.toHaveProperty(
      "offers",
    );
  },
);

test("keeps the advertised fixed price and direct request for an ordinary household offer", async () => {
  const { container } = await showOffer(
    "recurring-household-laundry-collection",
    "fixed",
  );

  expect(screen.getAllByRole("link", { name: "Request service" })).toHaveLength(
    2,
  );
  expect(screen.getAllByText(/2,500/)).toHaveLength(2);
  expect(screen.getByText("Quote on request")).toBeVisible();
  const markup = container.querySelector('script[type="application/ld+json"]');
  expect(JSON.parse(markup?.textContent ?? "{}").offers).toMatchObject({
    price: 2500,
    priceCurrency: "KES",
  });
});
