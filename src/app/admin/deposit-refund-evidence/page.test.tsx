import { render, screen } from "@testing-library/react";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import AdminRefundEvidence from "./page";

jest.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("not found");
  },
}));
jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const admin = "3dbf31bb-8aec-4e60-8c64-5cdd8db58cc5";
const statement = "5c53e653-679b-4bf9-8f79-3dcfba709f4e";
const authorization = "c9788bce-5c10-48f1-98da-cafda29cf48f";
const rpc = jest.fn();
const response = jest.fn();

beforeAll(() => {
  if (!AbortSignal.timeout)
    Object.defineProperty(AbortSignal, "timeout", {
      configurable: true,
      value: () => new AbortController().signal,
    });
});

beforeEach(() => {
  jest.resetAllMocks();
  jest.mocked(requireAdmin).mockResolvedValue({ userId: admin, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal: response });
});

test("shows the accounting effect of a flagged reversal and keeps connector fields private", async () => {
  response.mockResolvedValueOnce({
    error: null,
    data: {
      count: 1,
      rows: [
        {
          id: admin,
          statement_id: statement,
          transaction_id: authorization,
          rationale: "provider_reversed",
          status: "REVERSED",
          amount: 10000,
          currency: "KES",
          occurred_at: "2026-12-08T08:00:00Z",
          reversal_applied: true,
          reference: `DF-${authorization}`,
          phone: "254700311920",
          wallet_entry: "wallet-proof-should-be-private",
        },
      ],
    },
  });
  render(
    await AdminRefundEvidence({ searchParams: Promise.resolve({ statement }) }),
  );
  expect(rpc).toHaveBeenCalledWith("get_admin_lease_deposit_refund_evidence", {
    p_actor_id: admin,
    p_statement_id: statement,
    p_offset: 0,
  });
  expect(
    screen.getByRole("heading", { name: "Provider reported a reversal" }),
  ).toBeVisible();
  expect(screen.getByText("Held balance restored")).toBeVisible();
  expect(
    screen.queryByText(/254700311920|wallet-proof-should-be-private/),
  ).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /approve|pay|mark/i }),
  ).not.toBeInTheDocument();
});

test("requires an admin before calling the database and treats invalid UUIDs as local input errors", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValueOnce({ userId: null, error: "Admin access required." });
  await expect(AdminRefundEvidence()).rejects.toThrow("not found");
  expect(rpc).not.toHaveBeenCalled();
  render(
    await AdminRefundEvidence({
      searchParams: Promise.resolve({ statement: ["first", "second"] }),
    }),
  );
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Enter one complete statement ID.",
  );
  expect(rpc).not.toHaveBeenCalled();
});
