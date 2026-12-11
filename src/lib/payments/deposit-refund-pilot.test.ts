/** @jest-environment node */
import { createAdminClient } from "@/lib/supabase/admin";
import { getDepositRefundDispatchAccounts } from "./deposit-refund-dispatch-config";
import { inspectDepositRefundPilot } from "./deposit-refund-pilot";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const merchant = "ab000001-004c-4210-9a24-6fc22881a04a";
const alternate = "ab000002-004c-4210-9a24-6fc22881a04a";
const dispatch = {
  merchantId: merchant,
  keyId: "ab000003-004c-4210-9a24-6fc22881a04a",
  channelId: "ab000004-004c-4210-9a24-6fc22881a04a",
  apiKey: "pp_live_redacted_fixture_dispatch",
};
const monitor = {
  merchantId: merchant,
  apiKey: "pp_live_redacted_fixture_monitor",
};
const rpc = jest.fn();
const abortSignal = jest.fn();
const originalEnvironment = process.env;

beforeEach(() => {
  process.env = {
    ...originalEnvironment,
    DEPOSIT_REFUND_DISPATCH_ENABLED: "false",
    DEPOSIT_REFUND_DISPATCH_ACCOUNTS: JSON.stringify([dispatch]),
    DEPOSIT_REFUND_MONITORING_ACCOUNTS: JSON.stringify([monitor]),
    PALPLUSS_API_KEY: "pp_live_redacted_fixture_collection",
  };
  jest.clearAllMocks();
  jest.mocked(createAdminClient).mockReturnValue({
    rpc,
  } as unknown as ReturnType<typeof createAdminClient>);
  rpc.mockReturnValue({ abortSignal });
  abortSignal.mockResolvedValue({ data: "eligible", error: null });
});

afterEach(() => {
  process.env = originalEnvironment;
});

test("inspects the named merchant without enabling dispatch or disclosing credentials", async () => {
  const report = await inspectDepositRefundPilot(merchant);
  expect(report).toEqual({
    dispatch_enabled: false,
    dispatch_account_configured: true,
    monitor_account_configured: true,
    source: { outcome: "eligible" },
    external_verification: "not_checked",
  });
  expect(getDepositRefundDispatchAccounts()).toEqual([]);
  expect(rpc.mock.calls).toEqual([
    ["inspect_lease_deposit_refund_pilot_source", { p_merchant_id: merchant }],
  ]);
  expect(abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(JSON.stringify(report)).not.toContain("redacted_fixture");
  expect(JSON.stringify(report)).not.toContain(merchant);
});

test("uses the same merchant binding as the enabled dispatch worker", async () => {
  process.env.DEPOSIT_REFUND_DISPATCH_ENABLED = "true";
  const report = await inspectDepositRefundPilot(merchant);
  expect(report).toMatchObject({
    dispatch_enabled: true,
    dispatch_account_configured: true,
    monitor_account_configured: true,
  });
  expect(getDepositRefundDispatchAccounts()).toEqual([dispatch]);
});

test("does not credit one merchant with another merchant's settings", async () => {
  abortSignal.mockResolvedValueOnce({ data: "not_enrolled", error: null });
  const report = await inspectDepositRefundPilot(alternate);
  expect(report).toMatchObject({
    dispatch_account_configured: false,
    monitor_account_configured: false,
    source: { outcome: "not_enrolled" },
  });
  expect(rpc).toHaveBeenCalledWith("inspect_lease_deposit_refund_pilot_source", {
    p_merchant_id: alternate,
  });
});

test("dispatch configuration requires a separate matching monitor credential", async () => {
  process.env.DEPOSIT_REFUND_DISPATCH_ENABLED = "true";
  process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS = JSON.stringify([
    { ...monitor, merchantId: alternate },
  ]);
  expect(await inspectDepositRefundPilot(merchant)).toMatchObject({
    dispatch_account_configured: false,
    monitor_account_configured: false,
  });
  expect(getDepositRefundDispatchAccounts()).toEqual([]);

  process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS = JSON.stringify([
    { ...monitor, apiKey: dispatch.apiKey },
  ]);
  expect(await inspectDepositRefundPilot(merchant)).toMatchObject({
    dispatch_account_configured: false,
    monitor_account_configured: true,
  });
  expect(getDepositRefundDispatchAccounts()).toEqual([]);
});

test("malformed configuration does not block the named source check", async () => {
  process.env.DEPOSIT_REFUND_DISPATCH_ACCOUNTS = "{";
  process.env.DEPOSIT_REFUND_MONITORING_ACCOUNTS = "[";
  abortSignal.mockResolvedValueOnce({ data: "ineligible", error: null });
  expect(await inspectDepositRefundPilot(merchant)).toMatchObject({
    dispatch_account_configured: false,
    monitor_account_configured: false,
    source: { outcome: "ineligible" },
  });
});

test.each([
  "",
  "00000000-0000-0000-0000-000000000000",
  merchant.toUpperCase(),
])("rejects an invalid merchant scope without using the database", async (scope) => {
  expect(await inspectDepositRefundPilot(scope)).toMatchObject({
    dispatch_account_configured: false,
    monitor_account_configured: false,
    source: { outcome: "invalid_scope" },
  });
  expect(createAdminClient).not.toHaveBeenCalled();
});

test("unexpected response fields and database errors are never returned", async () => {
  abortSignal.mockResolvedValueOnce({
    data: { outcome: "eligible", apiKey: dispatch.apiKey },
    error: null,
  });
  const unexpected = await inspectDepositRefundPilot(merchant);
  expect(unexpected.source).toEqual({ outcome: "unavailable" });
  expect(JSON.stringify(unexpected)).not.toContain(dispatch.apiKey);

  abortSignal.mockResolvedValueOnce({
    data: null,
    error: { message: dispatch.apiKey },
  });
  const unavailable = await inspectDepositRefundPilot(merchant);
  expect(unavailable.source).toEqual({ outcome: "unavailable" });
  expect(JSON.stringify(unavailable)).not.toContain(dispatch.apiKey);
});

test("a database constructor failure returns only the unavailable status", async () => {
  jest.mocked(createAdminClient).mockImplementationOnce(() => {
    throw new Error(dispatch.apiKey);
  });
  const report = await inspectDepositRefundPilot(merchant);
  expect(report.source).toEqual({ outcome: "unavailable" });
  expect(JSON.stringify(report)).not.toContain(dispatch.apiKey);
});
