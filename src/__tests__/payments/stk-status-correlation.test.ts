/** @jest-environment node */
import type { StkQueryResult } from "@/lib/payments/mpesa";

const checkoutId = "ws_CO_test_checkout";
const queryEndpoint =
  "https://daraja.example.invalid/mpesa/stkpushquery/v1/query";
const matchingResult = {
  ResponseCode: "0",
  ResponseDescription: "The service request has been accepted successfully.",
  MerchantRequestID: "test-merchant-request",
  CheckoutRequestID: checkoutId,
  ResultCode: "0",
  ResultDesc: "The service request is processed successfully.",
};

jest.mock("@/lib/payments/mpesa-config", () => ({
  getMpesaConfig: () => ({
    baseUrl: "https://daraja.example.invalid",
    consumerKey: "test-key",
    consumerSecret: "test-secret",
    shortcode: "174379",
    passkey: "test-passkey",
  }),
}));

async function query(requestId = checkoutId, requireMatchingCheckout = true) {
  let result: StkQueryResult | undefined;
  await jest.isolateModulesAsync(async () => {
    const { queryStkPushStatus } = await import("@/lib/payments/mpesa");
    result = requireMatchingCheckout
      ? await queryStkPushStatus(requestId, { requireMatchingCheckout: true })
      : await queryStkPushStatus(requestId);
  });
  return result;
}

function mockQuery(response: () => Response) {
  return jest.spyOn(global, "fetch").mockImplementation(async (url) => {
    if (String(url).includes("/oauth/")) {
      return Response.json({ access_token: "test-token", expires_in: "3599" });
    }
    if (String(url) !== queryEndpoint) throw new Error("Unexpected test URL");
    return response();
  });
}

afterEach(() => jest.restoreAllMocks());

it("accepts a Daraja success with an exact echoed checkout and sends only a status query", async () => {
  const fetch = mockQuery(() => Response.json(matchingResult));

  expect(await query()).toEqual({
    success: true,
    resultCode: "0",
    resultDesc: matchingResult.ResultDesc,
  });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenLastCalledWith(
    queryEndpoint,
    expect.objectContaining({ method: "POST", cache: "no-store" }),
  );
  const body = JSON.parse(String(fetch.mock.lastCall?.[1]?.body));
  expect(body.CheckoutRequestID).toBe(checkoutId);
});

it.each([0, 1032, 1037])(
  "normalizes a correlated numeric result without deciding what code %s means",
  async (code) => {
    mockQuery(() =>
      Response.json({
        ...matchingResult,
        ResponseCode: 0,
        ResultCode: code,
      }),
    );

    expect(await query()).toMatchObject({
      success: true,
      resultCode: String(code),
    });
  },
);

it.each([
  ["another checkout", { CheckoutRequestID: "ws_CO_different_checkout" }],
  ["a missing checkout echo", { CheckoutRequestID: undefined }],
  ["a rejected query", { ResponseCode: "1" }],
  ["a missing query response code", { ResponseCode: undefined }],
  ["acknowledgment without a result", { ResultCode: undefined }],
  ["a malformed success result", { ResultCode: "0e1" }],
  ["a boolean result", { ResultCode: false }],
])("reports unverifiable status with %s", async (_name, change) => {
  mockQuery(() => Response.json({ ...matchingResult, ...change }));

  expect(await query()).toEqual({
    success: false,
    error: "M-Pesa did not return a verified status for this checkout.",
  });
});

it("does not contact Daraja for a blank checkout reference in strict mode", async () => {
  const fetch = mockQuery(() => Response.json(matchingResult));

  expect(await query(" ")).toMatchObject({ success: false });
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps the previous one-argument response behavior", async () => {
  const resultDesc = "Status available without correlation fields";
  mockQuery(() => Response.json({ ResultCode: "0", ResultDesc: resultDesc }));

  expect(await query(checkoutId, false)).toEqual({
    success: true,
    resultCode: "0",
    resultDesc,
  });
});
