import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { enabledRentNoticeChannels } from "@/lib/notifications/rent-provider";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import RentUpdatesPage from "./page";
import { saveRentDelivery } from "./actions";

jest.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(path);
  },
}));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("@/components/dashboard/services", () => ({
  CustomerDashboardShell: ({ children }: { children: ReactNode }) => (
    <main>{children}</main>
  ),
}));
jest.mock("@/lib/services/dashboard", () => ({
  getCustomerUnreadMessageCount: jest.fn(async () => 0),
}));
jest.mock("@/lib/notifications/rent-provider", () => ({
  enabledRentNoticeChannels: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/lib/supabase/server", () => ({ createClient: jest.fn() }));
jest.mock("./actions", () => ({ saveRentDelivery: jest.fn() }));

const actor = "30000000-0000-4000-8000-000000000001";
const attempt = "30000000-0000-4000-8000-000000000002";
const created = "2026-12-07T22:01:00+00:00";
const notice = {
  id: "30000000-0000-4000-8000-000000000003",
  kind: "receipt",
  month: "2026-11",
  amount: 1000.25,
  currency: "KES",
  due_on: null,
  attempt_id: attempt,
  unit_label: "B3",
  created_at: created,
};
const empty = {
  channel: "in_app",
  available_channels: ["in_app"],
  notices: [],
};
const rpc = jest.fn();
const getUser = jest.fn();

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(enabledRentNoticeChannels).mockReturnValue(["email", "whatsapp"]);
  getUser.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  jest.mocked(createClient).mockResolvedValue({
    auth: { getUser },
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null }) }),
      }),
    }),
  } as unknown as Awaited<ReturnType<typeof createClient>>);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

test("lists historical updates with dates, amounts, and receipt links for receipt notices only", async () => {
  rpc.mockResolvedValue({
    data: {
      channel: "in_app",
      available_channels: ["in_app", "email", "sms"],
      notices: [
        notice,
        {
          ...notice,
          id: "30000000-0000-4000-8000-000000000004",
          kind: "overdue",
          month: "2026-12",
          amount: 1500,
          due_on: "2026-12-05",
        },
      ],
    },
    error: null,
  });
  render(await RentUpdatesPage());
  expect(rpc).toHaveBeenCalledWith("get_my_rent_notices", {
    p_actor_id: actor,
  });
  const [receipt, reminder] = screen.getAllByRole("listitem");
  expect(receipt).toHaveTextContent("November 2026 rent · Unit B3");
  expect(receipt).toHaveTextContent("KES 1,000.25");
  expect(receipt).toHaveTextContent("8 Dec 2026");
  expect(
    within(receipt).getByRole("link", { name: /View receipt/ }),
  ).toHaveAttribute("href", `/api/payments/rent/receipts/${attempt}`);
  expect(reminder).toHaveTextContent("Due 5 Dec 2026");
  expect(within(reminder).queryByRole("link")).not.toBeInTheDocument();
  expect(
    screen.getByRole("link", { name: "View current rent" }),
  ).toHaveAttribute("href", "/dashboard/rent");
  const delivery = screen.getByRole("combobox", { name: "Deliver updates to" });
  expect(delivery).toHaveValue("in_app");
  expect(
    within(delivery)
      .getAllByRole("option")
      .map((option) => option.textContent),
  ).toEqual(["In MitaSafi only", "Email"]);
});

test("can explicitly clear a paused external preference and gives save feedback", async () => {
  rpc.mockResolvedValue({
    data: { ...empty, channel: "sms", available_channels: ["in_app", "sms"] },
    error: null,
  });
  jest.mocked(saveRentDelivery).mockResolvedValue({ savedChannel: "in_app" });
  render(await RentUpdatesPage());
  expect(
    screen.getByText(/Your other delivery option is unavailable/),
  ).toBeVisible();
  expect(screen.getByRole("combobox")).toHaveValue("in_app");
  fireEvent.click(screen.getByRole("button", { name: "Save preference" }));
  await waitFor(() => expect(saveRentDelivery).toHaveBeenCalled());
  expect(await screen.findByText("Delivery preference saved.")).toBeVisible();
});

test("separates ordinary empty history from malformed or unavailable data", async () => {
  rpc.mockResolvedValueOnce({ data: empty, error: null });
  const view = render(await RentUpdatesPage());
  expect(screen.getByText(/No rent updates yet/)).toBeVisible();
  expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  view.unmount();
  rpc.mockResolvedValueOnce({
    data: { ...empty, notices: [{ ...notice, attempt_id: "bad-link" }] },
    error: null,
  });
  render(await RentUpdatesPage());
  expect(
    screen.getByRole("heading", { name: "Couldn’t load your updates" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Try again" })).toHaveAttribute(
    "href",
    "/dashboard/rent/updates",
  );
  expect(screen.queryByText(/No rent updates yet/)).not.toBeInTheDocument();
});

test("redirects unsigned renters before reading private history", async () => {
  getUser.mockResolvedValueOnce({ data: { user: null }, error: null });
  await expect(RentUpdatesPage()).rejects.toThrow(
    "/login?redirectTo=%2Fdashboard%2Frent%2Fupdates",
  );
  expect(createAdminClient).not.toHaveBeenCalled();
});
