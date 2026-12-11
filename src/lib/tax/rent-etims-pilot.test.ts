/** @jest-environment node */

import { inspectRentEtimsPilot } from "./rent-etims-pilot";

jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({ rpc: mockRpc }),
}));

const mockRpc = jest.fn();
const leaseId = "854174f0-63de-4612-ba06-bdab5e4c81d9";
const sourceEnv = process.env;
const fixtureToken = "fixture-token-for-configuration";
const fixtureUrl = "https://isolated-tax-bridge.example.invalid/pilot";

function readResult(data: unknown, error: unknown = null) {
  return { abortSignal: jest.fn().mockResolvedValue({ data, error }) };
}

beforeEach(() => {
  process.env = {
    ...sourceEnv,
    RENT_ETIMS_ENABLED: "false",
    RENT_ETIMS_CREDIT_NOTES_ENABLED: "true",
    RENT_ETIMS_CONNECTOR_URL: fixtureUrl,
    RENT_ETIMS_CONNECTOR_TOKEN: fixtureToken,
  };
  mockRpc.mockReset();
});

afterEach(() => {
  process.env = sourceEnv;
  jest.restoreAllMocks();
});

test("inspects one named lease with no connector call or sensitive output", async () => {
  const fetch = jest.spyOn(globalThis, "fetch").mockRejectedValue(new Error());
  const read = readResult({
    outcome: "eligible",
    credit_notes_eligible: true,
    account_key: "private-issuer-fixture",
    lease_id: leaseId,
  });
  mockRpc.mockReturnValueOnce(read);

  const result = await inspectRentEtimsPilot(leaseId);
  expect(result).toEqual({
    invoices_enabled: false,
    credit_notes_enabled: true,
    connector_configured: true,
    lease: { outcome: "eligible", credit_notes_eligible: true },
    external_verification: "not_checked",
  });
  expect(mockRpc.mock.calls).toEqual([
    ["inspect_rent_etims_pilot_lease", { p_lease_id: leaseId }],
  ]);
  expect(read.abortSignal).toHaveBeenCalledWith(expect.any(AbortSignal));
  expect(fetch).not.toHaveBeenCalled();
});

test.each(["", "invalid", "00000000-0000-0000-0000-000000000000"])(
  "rejects invalid scope before a database call (%s)",
  async (scope) => {
    const result = await inspectRentEtimsPilot(scope);
    expect(result.lease).toEqual({
      outcome: "invalid_scope",
      credit_notes_eligible: false,
    });
    expect(mockRpc).not.toHaveBeenCalled();
  },
);

test("reports configuration independently of enrollment", async () => {
  process.env.RENT_ETIMS_ENABLED = "true";
  process.env.RENT_ETIMS_CREDIT_NOTES_ENABLED = "TRUE";
  process.env.RENT_ETIMS_CONNECTOR_URL = "http://bridge.example.invalid";
  mockRpc.mockReturnValueOnce(
    readResult({ outcome: "not_enrolled", credit_notes_eligible: false }),
  );

  expect(await inspectRentEtimsPilot(leaseId)).toEqual({
    invoices_enabled: true,
    credit_notes_enabled: false,
    connector_configured: false,
    lease: { outcome: "not_enrolled", credit_notes_eligible: false },
    external_verification: "not_checked",
  });
});

test("fails closed on malformed or contradictory enrollment evidence", async () => {
  mockRpc.mockReturnValueOnce(
    readResult({ outcome: "ineligible", credit_notes_eligible: true }),
  );
  expect((await inspectRentEtimsPilot(leaseId)).lease).toEqual({
    outcome: "unavailable",
    credit_notes_eligible: false,
  });
});

test("keeps errors and unavailable migration diagnostics out of the report", async () => {
  mockRpc.mockReturnValueOnce(
    readResult(null, { code: "PGRST202", message: "private fixture details" }),
  );
  mockRpc.mockImplementationOnce(() => {
    throw new Error("private configuration fixture");
  });
  for (let attempt = 0; attempt < 2; attempt++) {
    expect((await inspectRentEtimsPilot(leaseId)).lease).toEqual({
      outcome: "unavailable",
      credit_notes_eligible: false,
    });
  }
});
