import { render, screen } from "@testing-library/react";
import { getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";
import PaymentIssuePage from "./page";

jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
  redirect: () => {
    throw new Error("sign in");
  },
}));
jest.mock("@/lib/cache/queries", () => ({ getCachedUser: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("@/components/landing/home-font", () => ({
  homeFont: { variable: "font" },
}));
jest.mock("./IssueForm", () => ({
  IssueForm: () => <div>Payment issue controls</div>,
}));

const attempt = "6c41e495-9652-4d2a-bfe2-47e0a6624a43";
const actor = "d3d398ce-6d29-49d2-b3f3-8faaeb9e278e";
const requestTime = "2026-12-08T13:00:00+03:00";
const rpc = jest.fn();
const closedCase = {
  attempt_id: attempt,
  amount: 1250.5,
  currency: "KES",
  paid_on: "2026-12-08",
  attempt_started_at: requestTime,
  can_request: true,
  can_manage: false,
  request: {
    id: "cfeb3ddb-fc54-4d24-9120-574eb92374e0",
    status: "closed",
    reason: "duplicate",
    requested_at: requestTime,
    closed_at: requestTime,
    history: [
      {
        id: "1d828d05-8a3a-4fc6-9bfe-1667849d615d",
        action: "closed",
        created_at: requestTime,
      },
    ],
  },
};

const load = () =>
  PaymentIssuePage({ params: Promise.resolve({ id: attempt }) });

beforeEach(() => {
  jest.resetAllMocks();
  jest
    .mocked(getCachedUser)
    .mockResolvedValue({ user: { id: actor }, error: null } as Awaited<
      ReturnType<typeof getCachedUser>
    >);
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
});

test("a case closed before submission does not suggest that the payer should expect money", async () => {
  rpc.mockResolvedValue({ data: closedCase, error: null });
  render(await load());
  expect(
    screen.getByRole("heading", { name: "Case closed" }),
  ).toBeInTheDocument();
  expect(
    screen.getByText(/closed this report without sending a reversal request/i),
  ).toBeInTheDocument();
  expect(
    screen.queryByText(/check the original M-Pesa account/i),
  ).not.toBeInTheDocument();
});

test("a submitted case can have been closed without evidence of returned funds", async () => {
  rpc.mockResolvedValue({
    data: {
      ...closedCase,
      request: { ...closedCase.request, submitted_at: requestTime },
    },
    error: null,
  });
  render(await load());
  expect(
    screen.getByText(/check the original M-Pesa account/i),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("heading", { name: "Palpluss case" }),
  ).not.toBeInTheDocument();
});

test("the server makes an inaccessible payment issue indistinguishable from a missing one", async () => {
  rpc.mockResolvedValue({ data: null, error: null });
  await expect(load()).rejects.toThrow("not found");
  expect(rpc).toHaveBeenCalledWith("get_tenant_rent_reversal", {
    p_actor_id: actor,
    p_attempt_id: attempt,
  });
});
