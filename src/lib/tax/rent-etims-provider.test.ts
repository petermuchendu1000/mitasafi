/** @jest-environment node */

import {
  getRentEtimsConnector,
  processRentEtimsCreditNote,
  processRentEtimsInvoice,
  readRentEtimsCreditNoteDocument,
  readRentEtimsDocument,
  type RentEtimsClaim,
  type RentEtimsCreditNoteClaim,
} from "./rent-etims-provider";

jest.mock("server-only", () => ({}), { virtual: true });

const originalEnv = process.env;
const root = "https://bridge.example/v1";
const token = "fixture_opaque_connector_token";
const claim: RentEtimsClaim = {
  id: "3340c86a-d66b-4c60-afa7-e0b13a063f43",
  token: "31e669d6-5040-4ac8-b09b-473c93f49d12",
  operation: "issue",
  account_key: "rent-account:ab25",
  item_key: "rental_class.01",
  bill_id: "b4476ab3-0304-47bc-8b9b-49fe5d59cf68",
  period: "2025-06",
  amount: 24_720.49,
  currency: "KES",
  issued_on: "2025-06-04",
};
const invoiceNumber = "EXAMPLE-CU-4621";
const payload = {
  version: 1,
  id: claim.id,
  account_key: claim.account_key,
  item_key: claim.item_key,
  bill_id: claim.bill_id,
  period: claim.period,
  amount: claim.amount,
  currency: claim.currency,
  bill_issued_on: claim.issued_on,
};
const evidence = {
  ...payload,
  status: "issued",
  invoice_number: invoiceNumber,
  issued_on: "2025-06-05",
  verification_code: "fixture-57a1",
};
const config = { baseUrl: root, token };
const document = { id: claim.id, invoice_number: invoiceNumber };
const pdfHeaders = {
  "content-type": "application/pdf",
  "x-rent-etims-invoice-number": invoiceNumber,
};

let fetchMock: jest.SpyInstance;

beforeEach(() => {
  process.env = {
    ...originalEnv,
    RENT_ETIMS_CONNECTOR_URL: `${root}/`,
    RENT_ETIMS_CONNECTOR_TOKEN: token,
  };
  fetchMock = jest
    .spyOn(global, "fetch")
    .mockRejectedValue(new Error("fixture needed"));
});

afterEach(() => {
  process.env = originalEnv;
  jest.restoreAllMocks();
});

test("requires a configured safe HTTPS prefix and bearer secret", () => {
  expect(getRentEtimsConnector()).toEqual(config);
  process.env.RENT_ETIMS_CONNECTOR_URL = "https://bridge.example:443/v1";
  expect(getRentEtimsConnector()).toEqual(config);
  delete process.env.RENT_ETIMS_CONNECTOR_TOKEN;
  expect(getRentEtimsConnector()).toBeNull();
  process.env.RENT_ETIMS_CONNECTOR_TOKEN = "invalid token with whitespace";
  expect(getRentEtimsConnector()).toBeNull();
});

test.each([
  "http://bridge.example/v1",
  "https://bridge.example:8080/v1",
  "https://bridge.example/v1?next=https://elsewhere.example",
  "https://bridge.example/v1#fragment",
  "https://username:password@bridge.example/v1",
  "https://bridge.example/v1/../other",
  "https://bridge.example/v1/%2e%2e/other",
  "https://bridge.example/v1\\elsewhere.example",
  "https://127.0.0.1/v1",
  "https://[::1]/v1",
  "https://localhost/v1",
  "https://bridge.internal/v1",
])("rejects unsafe endpoint %s", (value) => {
  process.env.RENT_ETIMS_CONNECTOR_URL = value;
  expect(getRentEtimsConnector()).toBeNull();
});

test("sends one idempotent POST with immutable bill data and returns only issued evidence", async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...evidence, private_note: "discard" }),
  );
  await expect(processRentEtimsInvoice(config, claim)).resolves.toEqual({
    outcome: "issued",
    invoice_number: invoiceNumber,
    issued_on: "2025-06-05",
    verification_code: "fixture-57a1",
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(`${root}/rent-invoices`, {
    method: "POST",
    headers: {
      accept: "application/json",
      "content-type": "application/json",
      "idempotency-key": claim.id,
      authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(payload),
    redirect: "manual",
    cache: "no-store",
    signal: expect.any(AbortSignal),
  });
});

test("checks a timed-out issue by stable ID without making a second POST", async () => {
  fetchMock
    .mockRejectedValueOnce(new DOMException("Aborted", "TimeoutError"))
    .mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ ...payload, status: "pending" }))
    .mockResolvedValueOnce(
      Response.json({ ...evidence, verification_code: undefined }),
    );
  const check = { ...claim, operation: "check" } as const;
  await expect(processRentEtimsInvoice(config, claim)).resolves.toEqual({
    outcome: "pending",
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  await expect(processRentEtimsInvoice(config, check)).resolves.toEqual({
    outcome: "pending",
  });
  await expect(processRentEtimsInvoice(config, check)).resolves.toEqual({
    outcome: "pending",
  });
  await expect(processRentEtimsInvoice(config, check)).resolves.toEqual({
    outcome: "issued",
    invoice_number: invoiceNumber,
    issued_on: "2025-06-05",
    verification_code: null,
  });
  expect(fetchMock.mock.calls.slice(1)).toEqual(
    Array.from({ length: 3 }, () => [
      `${root}/rent-invoices/${claim.id}`,
      {
        method: "GET",
        headers: {
          accept: "application/json",
          authorization: `Bearer ${token}`,
        },
        redirect: "manual",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      },
    ]),
  );
});

test.each([204, 408, 409, 425, 429, 500, 503])(
  "leaves HTTP %d pending with a single request",
  async (status) => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status }));
    await expect(processRentEtimsInvoice(config, claim)).resolves.toEqual({
      outcome: "pending",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  },
);

test.each([301, 302, 307, 308, 400, 401, 403, 410, 422])(
  "handles HTTP %d as review without following redirects",
  async (status) => {
    fetchMock.mockResolvedValueOnce(
      new Response(null, {
        status,
        headers: { location: "https://elsewhere.example/leak" },
      }),
    );
    await expect(processRentEtimsInvoice(config, claim)).resolves.toEqual({
      outcome: "review",
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1]).toEqual(
      expect.objectContaining({ redirect: "manual" }),
    );
  },
);

test.each([
  ["ref", { id: claim.bill_id }],
  ["account", { account_key: "rent-account:wrong" }],
  ["item", { item_key: "other" }],
  ["bill", { bill_id: claim.id }],
  ["period", { period: "2025-05" }],
  ["version", { version: 2 }],
  ["cent amount", { amount: claim.amount + 0.01 }],
  ["cent precision", { amount: claim.amount + 0.002 }],
  ["currency", { currency: "USD" }],
  ["bill date", { bill_issued_on: "2025-06-05" }],
  ["invoice before bill", { issued_on: "2025-06-03" }],
  ["future invoice", { issued_on: "2199-06-05" }],
  ["invalid date", { issued_on: "2025-06-31" }],
  ["invalid invoice ID", { invoice_number: " invoice number " }],
  ["invalid verification", { verification_code: "<script>" }],
  ["declined", { status: "rejected" }],
  ["unexpected status", { status: "success" }],
])("sends %s evidence to review", async (_label, fields) => {
  fetchMock.mockResolvedValueOnce(Response.json({ ...evidence, ...fields }));
  await expect(processRentEtimsInvoice(config, claim)).resolves.toEqual({
    outcome: "review",
  });
});

test("rejects invalid claims without sending anything", async () => {
  const invalid = {
    ...claim,
    id: "../../elsewhere",
    amount: 0.001,
  };
  await expect(processRentEtimsInvoice(config, invalid)).resolves.toEqual({
    outcome: "review",
  });
  expect(fetchMock).not.toHaveBeenCalled();
});

test("rejects malformed and oversized JSON, even without a content-length header", async () => {
  fetchMock
    .mockResolvedValueOnce(
      new Response("text, not JSON", {
        headers: { "content-type": "application/json" },
      }),
    )
    .mockResolvedValueOnce(
      new Response(new Uint8Array(20_000), {
        headers: { "content-type": "application/json" },
      }),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify(evidence), {
        headers: { "content-type": "text/html" },
      }),
    );
  for (let request = 0; request < 3; request++) {
    await expect(processRentEtimsInvoice(config, claim)).resolves.toEqual({
      outcome: "review",
    });
  }
});

test("gets the matching bounded PDF and never forwards upstream names or accepts the wrong ID", async () => {
  const body = new TextEncoder().encode("%PDF-1.7\nmocked only");
  fetchMock
    .mockResolvedValueOnce(
      new Response(body, {
        headers: {
          ...pdfHeaders,
          "content-disposition": "filename=foreign.pdf",
        },
      }),
    )
    .mockResolvedValueOnce(
      new Response(body, {
        headers: { ...pdfHeaders, "x-rent-etims-invoice-number": "WRONG-ID" },
      }),
    );

  await expect(readRentEtimsDocument(config, document)).resolves.toEqual(body);
  await expect(readRentEtimsDocument(config, document)).resolves.toBeNull();
  await expect(
    readRentEtimsDocument(config, { ...document, id: "../../elsewhere" }),
  ).resolves.toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(fetchMock).toHaveBeenCalledWith(
    `${root}/rent-invoices/${claim.id}/document`,
    {
      method: "GET",
      headers: { accept: "application/pdf", authorization: `Bearer ${token}` },
      redirect: "manual",
      cache: "no-store",
      signal: expect.any(AbortSignal),
    },
  );
});

test("rejects PDF spoofing, oversized streams and redirects", async () => {
  const huge = new Uint8Array(5 * 1024 * 1024 + 1);
  huge.set(new TextEncoder().encode("%PDF-"));
  fetchMock
    .mockResolvedValueOnce(
      new Response("%PDF-1.7", {
        headers: {
          ...pdfHeaders,
          "content-type": "application/pdf; charset=utf-8",
        },
      }),
    )
    .mockResolvedValueOnce(new Response("<html>", { headers: pdfHeaders }))
    .mockResolvedValueOnce(
      new Response(new Uint8Array([0xa5, 0xd0, 0xc4, 0xc6, 0xad]), {
        headers: pdfHeaders,
      }),
    )
    .mockResolvedValueOnce(
      new Response("%PDF-1.7", {
        headers: { ...pdfHeaders, "content-length": String(huge.length) },
      }),
    )
    .mockResolvedValueOnce(new Response(huge, { headers: pdfHeaders }))
    .mockResolvedValueOnce(
      new Response(null, {
        status: 302,
        headers: { location: "https://elsewhere.example/no" },
      }),
    );
  for (let request = 0; request < 6; request++) {
    await expect(readRentEtimsDocument(config, document)).resolves.toBeNull();
  }
});

describe("rent credit notes", () => {
  const creditClaim: RentEtimsCreditNoteClaim = {
    id: "799a4581-a838-44e9-918c-23a38e0be988",
    token: "f8455278-9f6e-492f-aa6a-290bf88b68c2",
    operation: "issue",
    account_key: claim.account_key,
    item_key: claim.item_key,
    bill_id: claim.bill_id,
    period: claim.period,
    amount: 4_400.49,
    currency: "KES",
    original_invoice_number: invoiceNumber,
    original_issued_on: evidence.issued_on,
    kind: "partial",
    reason: "agreed_reduction",
  };
  const creditPayload = {
    version: 1,
    id: creditClaim.id,
    account_key: creditClaim.account_key,
    item_key: creditClaim.item_key,
    bill_id: creditClaim.bill_id,
    period: creditClaim.period,
    amount: creditClaim.amount,
    currency: creditClaim.currency,
    original_invoice_number: creditClaim.original_invoice_number,
    original_issued_on: creditClaim.original_issued_on,
    kind: creditClaim.kind,
    reason: creditClaim.reason,
  };
  const noteNumber = "EXAMPLE-CN-4826";
  const creditEvidence = {
    ...creditPayload,
    status: "issued",
    note_number: noteNumber,
    issued_on: "2025-06-08",
    verification_code: "fixture-credit-862e",
  };

  test("submits only the immutable, original-invoice-scoped credit note", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json(
        {
          ...creditEvidence,
          provider_private_details: "discard",
        },
        { status: 201 },
      ),
    );
    await expect(
      processRentEtimsCreditNote(config, creditClaim),
    ).resolves.toEqual({
      outcome: "issued",
      note_number: noteNumber,
      issued_on: creditEvidence.issued_on,
      verification_code: creditEvidence.verification_code,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(`${root}/rent-credit-notes`, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": "application/json",
        "idempotency-key": creditClaim.id,
        authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(creditPayload),
      redirect: "manual",
      cache: "no-store",
      signal: expect.any(AbortSignal),
    });
  });

  test("recovers an ambiguous full credit note by GET for the same reference", async () => {
    const fullClaim = {
      ...creditClaim,
      amount: claim.amount,
      kind: "full",
      reason: "supply_cancelled",
    } as const;
    const fullPayload = {
      ...creditPayload,
      amount: fullClaim.amount,
      kind: "full",
      reason: "supply_cancelled",
    };
    fetchMock
      .mockRejectedValueOnce(new DOMException("Aborted", "TimeoutError"))
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(
        Response.json({ ...fullPayload, status: "pending" }, { status: 202 }),
      )
      .mockResolvedValueOnce(
        Response.json({
          ...creditEvidence,
          ...fullPayload,
          verification_code: undefined,
        }),
      );
    const check = { ...fullClaim, operation: "check" } as const;
    await expect(
      processRentEtimsCreditNote(config, fullClaim),
    ).resolves.toEqual({ outcome: "pending" });
    await expect(processRentEtimsCreditNote(config, check)).resolves.toEqual({
      outcome: "pending",
    });
    await expect(processRentEtimsCreditNote(config, check)).resolves.toEqual({
      outcome: "pending",
    });
    await expect(processRentEtimsCreditNote(config, check)).resolves.toEqual({
      outcome: "issued",
      note_number: noteNumber,
      issued_on: creditEvidence.issued_on,
      verification_code: null,
    });
    expect(
      fetchMock.mock.calls.map(([url, init]) => [url, init.method, init.body]),
    ).toEqual([
      [`${root}/rent-credit-notes`, "POST", JSON.stringify(fullPayload)],
      ...Array.from({ length: 3 }, () => [
        `${root}/rent-credit-notes/${creditClaim.id}`,
        "GET",
        undefined,
      ]),
    ]);
  });

  test.each([
    ["incorrect job", { id: claim.id }],
    ["incorrect original invoice", { original_invoice_number: "OTHER-CU" }],
    ["incorrect original date", { original_issued_on: "2025-06-06" }],
    ["incorrect bill", { bill_id: claim.id }],
    ["incorrect supplier route", { account_key: "other-account" }],
    ["incorrect item", { item_key: "other-item" }],
    ["incorrect billing month", { period: "2025-07" }],
    ["wrong cent amount", { amount: 4_400.48 }],
    ["wrong kind", { kind: "full" }],
    ["wrong reason", { reason: "billing_error" }],
    ["reuse of original number", { note_number: invoiceNumber }],
    ["unsafe note number", { note_number: "<script>" }],
    ["note before the original", { issued_on: "2025-06-04" }],
    ["future note", { issued_on: "2199-06-01" }],
    ["rejected credit note", { status: "rejected" }],
  ])("sends %s evidence to review", async (_label, fields) => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ ...creditEvidence, ...fields }),
    );
    await expect(
      processRentEtimsCreditNote(config, creditClaim),
    ).resolves.toEqual({ outcome: "review" });
  });

  test("rejects an invalid note claim before it reaches the bridge", async () => {
    await expect(
      processRentEtimsCreditNote(config, {
        ...creditClaim,
        original_issued_on: "2199-06-05",
      }),
    ).resolves.toEqual({ outcome: "review" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  test("reads the authenticated credit-note PDF only when the credit-note number matches", async () => {
    const bytes = new TextEncoder().encode("%PDF-1.7\ncredit-note fixture");
    const document = { id: creditClaim.id, note_number: noteNumber };
    const headers = {
      "content-type": "application/pdf",
      "x-rent-etims-credit-note-number": noteNumber,
    };
    fetchMock
      .mockResolvedValueOnce(new Response(bytes, { headers }))
      .mockResolvedValueOnce(
        new Response(bytes, {
          headers: {
            ...headers,
            "x-rent-etims-credit-note-number": "WRONG-NOTE",
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response(bytes, {
          headers: {
            "content-type": "application/pdf",
            "x-rent-etims-invoice-number": noteNumber,
          },
        }),
      )
      .mockResolvedValueOnce(
        new Response("<html>not a PDF</html>", { headers }),
      );
    await expect(
      readRentEtimsCreditNoteDocument(config, document),
    ).resolves.toEqual(bytes);
    for (let request = 0; request < 3; request++) {
      await expect(
        readRentEtimsCreditNoteDocument(config, document),
      ).resolves.toBeNull();
    }
    await expect(
      readRentEtimsCreditNoteDocument(config, { ...document, id: "../other" }),
    ).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock).toHaveBeenCalledWith(
      `${root}/rent-credit-notes/${creditClaim.id}/document`,
      {
        method: "GET",
        headers: {
          accept: "application/pdf",
          authorization: `Bearer ${token}`,
        },
        redirect: "manual",
        cache: "no-store",
        signal: expect.any(AbortSignal),
      },
    );
  });
});
