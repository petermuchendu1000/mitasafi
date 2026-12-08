import { render, screen, within } from "@testing-library/react";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { enabledRentNoticeChannels } from "@/lib/notifications/rent-provider";
import { createAdminClient } from "@/lib/supabase/admin";
import LandlordRentNoticeDelivery from "./page";

jest.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(to);
  },
}));
jest.mock("@/lib/cache/queries", () => ({
  getCachedRoles: jest.fn(),
  getCachedUser: jest.fn(),
}));
jest.mock("@/lib/notifications/rent-provider", () => ({
  enabledRentNoticeChannels: jest.fn(),
}));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const ownerId = "e8cb363c-3b46-4de8-b40f-c27519427a61";
const rpc = jest.fn();
const timeout = Object.getOwnPropertyDescriptor(AbortSignal, "timeout");

beforeAll(() => {
  if (!timeout)
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      value: () => new AbortController().signal,
    });
});

afterAll(() => {
  if (!timeout) Reflect.deleteProperty(AbortSignal, "timeout");
});

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: ownerId }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest.mocked(getCachedRoles).mockResolvedValue({
    roles: [{ role: "landlord", isVerified: false }],
    error: null,
  });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  jest.mocked(enabledRentNoticeChannels).mockReturnValue(["email"]);
});

test("reports provider acceptance and delivery separately, scoped to the session landlord", async () => {
  rpc.mockReturnValue({
    abortSignal: jest.fn().mockResolvedValue({
      error: null,
      data: {
        updates: 20,
        channels: [
          {
            channel: "email",
            pending: 2,
            accepted: 14,
            delivered: 3,
            unsuccessful: 0,
            unknown: 1,
            skipped: 2,
            email: "private@example.invalid",
          },
        ],
      },
    }),
  });
  render(await LandlordRentNoticeDelivery());
  expect(rpc).toHaveBeenCalledWith("get_landlord_rent_notice_delivery", {
    p_actor_id: ownerId,
  });
  const email = within(
    screen.getByRole("heading", { name: "Email" }).closest("li")!,
  );
  expect(email.getByText("Available for opt-in")).toBeInTheDocument();
  expect(email.getByText("Accepted").nextElementSibling).toHaveTextContent(
    "14",
  );
  expect(email.getByText("Delivered").nextElementSibling).toHaveTextContent(
    "3",
  );
  expect(email.getByText("Unconfirmed").nextElementSibling).toHaveTextContent(
    "1",
  );
  expect(screen.queryByText("private@example.invalid")).not.toBeInTheDocument();
});

test("checks landlord access before using the service role and handles a report outage", async () => {
  jest.mocked(getCachedRoles).mockResolvedValueOnce({
    roles: [{ role: "service_provider", isVerified: false }],
    error: null,
  });
  await expect(LandlordRentNoticeDelivery()).rejects.toThrow("/dashboard");
  expect(rpc).not.toHaveBeenCalled();
  rpc.mockReturnValue({
    abortSignal: jest
      .fn()
      .mockResolvedValue({ error: { message: "private fixture" }, data: null }),
  });
  render(await LandlordRentNoticeDelivery());
  expect(screen.getByRole("status")).toHaveTextContent(
    "Couldn’t load delivery activity.",
  );
  expect(screen.queryByText("private fixture")).not.toBeInTheDocument();
});
