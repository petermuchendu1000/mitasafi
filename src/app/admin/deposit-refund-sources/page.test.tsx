import { render, screen } from "@testing-library/react";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import AdminDepositRefundSourcesPage from "./page";
import { refundSourcesHref } from "./source-view";

jest.mock("@/lib/identity/require-admin", () => ({ requireAdmin: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));
jest.mock("./actions", () => ({ reviewDepositRefundSource: jest.fn() }));

const operator = "31613737-ef51-49cc-b153-43da32a87e37";
const landlord = {
  id: "59e3c64d-a7b6-426f-a758-5b3d9f7ececb",
  label: "Seasons Property",
  eligible: true,
};
const source = {
  id: "2465661c-ece1-4522-b832-9acdb4253c4a",
  landlord_id: landlord.id,
  landlord_label: landlord.label,
  merchant_id: "61a07561-69b9-4b8e-b3dd-e51f207ef453",
  status: "active",
  verification_reference: "CASE-412.A",
  verified_at: "2026-12-07T10:00:00.000002+00:00",
  suspended_at: null,
};
const rpc = jest.fn();
const abortSignal = jest.fn();

function load(params: { landlord?: string | string[]; page?: string } = {}) {
  return AdminDepositRefundSourcesPage({
    searchParams: Promise.resolve(params),
  });
}

beforeAll(() => {
  if (!AbortSignal.timeout) {
    Object.defineProperty(AbortSignal, "timeout", {
      value: () => new AbortController().signal,
      configurable: true,
    });
  }
});

beforeEach(() => {
  jest.clearAllMocks();
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: operator, error: null });
  jest
    .mocked(createAdminClient)
    .mockReturnValue({ rpc } as unknown as ReturnType<
      typeof createAdminClient
    >);
  rpc.mockReturnValue({ abortSignal });
  abortSignal.mockResolvedValue({
    data: { count: 0, rows: [], landlord: null },
    error: null,
  });
});

test("renders the empty account directory and its Payouts link", async () => {
  render(await load());
  expect(
    screen.getByRole("heading", { name: "Deposit refund funding" }),
  ).toBeVisible();
  expect(screen.getByRole("link", { name: "Payouts" })).toHaveAttribute(
    "href",
    "/admin/payouts",
  );
  expect(
    screen.getByText("No funding accounts have been verified."),
  ).toBeVisible();
  expect(rpc).toHaveBeenCalledWith("get_lease_deposit_refund_sources", {
    p_actor_id: operator,
    p_offset: 0,
  });
});

test("an exact active landlord match can add its first funding source", async () => {
  abortSignal.mockResolvedValue({
    data: { count: 0, rows: [], landlord },
    error: null,
  });
  render(await load({ landlord: landlord.id }));
  expect(screen.getByRole("heading", { name: landlord.label })).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Verify funding account" }),
  ).toBeVisible();
  expect(screen.getByLabelText("Palpluss merchant UUID")).toBeVisible();
  expect(rpc).toHaveBeenCalledWith("get_lease_deposit_refund_sources", {
    p_actor_id: operator,
    p_landlord_id: landlord.id,
    p_offset: 0,
  });
});

test("a verified source has a suspension control and no replacement form", async () => {
  abortSignal.mockResolvedValue({
    data: { count: 1, rows: [source], landlord },
    error: null,
  });
  render(await load({ landlord: landlord.id }));
  expect(screen.getByText("Suspend funding account")).toBeVisible();
  expect(screen.getByText(source.verification_reference)).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Verify funding account" }),
  ).not.toBeInTheDocument();
});

test("a suspended source can be reviewed again when the landlord is active", async () => {
  abortSignal.mockResolvedValue({
    data: {
      count: 1,
      rows: [
        { ...source, status: "suspended", suspended_at: source.verified_at },
      ],
      landlord,
    },
    error: null,
  });
  render(await load({ landlord: landlord.id }));
  expect(screen.getByText("Suspended", { selector: "span" })).toBeVisible();
  expect(screen.getByLabelText("Palpluss merchant UUID")).toHaveValue(
    source.merchant_id,
  );
  expect(screen.queryByText("Suspend funding account")).not.toBeInTheDocument();
});

test("links a directory result to an exact owner and keeps proof on the detail screen", async () => {
  abortSignal.mockResolvedValue({
    data: { count: 26, rows: [source], landlord: null },
    error: null,
  });
  render(await load({ page: "2" }));
  expect(
    screen.getByRole("link", { name: /Seasons Property/ }),
  ).toHaveAttribute("href", refundSourcesHref(landlord.id));
  expect(
    screen.queryByText(source.verification_reference),
  ).not.toBeInTheDocument();
  expect(rpc).toHaveBeenCalledWith("get_lease_deposit_refund_sources", {
    p_actor_id: operator,
    p_offset: 25,
  });
});

test("rejects repeated landlord parameters and does not read owner records", async () => {
  render(await load({ landlord: [landlord.id, landlord.id] }));
  expect(screen.getByRole("alert")).toHaveTextContent(
    /complete landlord account uuid/i,
  );
  expect(rpc).not.toHaveBeenCalled();
});

test("does not read records when admin authorization is unavailable", async () => {
  jest
    .mocked(requireAdmin)
    .mockResolvedValue({ userId: null, error: "Admin access required." });
  render(await load({ landlord: landlord.id }));
  expect(screen.getByRole("status")).toHaveTextContent(/couldn’t load/i);
  expect(createAdminClient).not.toHaveBeenCalled();
});
