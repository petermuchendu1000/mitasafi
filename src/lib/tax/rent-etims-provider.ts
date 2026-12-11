import "server-only";

import { isIP } from "node:net";
import { z } from "zod";
import { formatCivil, nairobiToday } from "@/lib/landlord/rent-status";

const timeoutMs = 8_000;
const jsonLimit = 16_384;
const pdfLimit = 5 * 1024 * 1024;
const invoicePath = "/rent-invoices";
const creditNotePath = "/rent-credit-notes";
const pdfSignature = Buffer.from("%PDF-");

const uuid = z.string().uuid();
const opaqueKey = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/);
const invoiceNumber = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/);
const verificationCode = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,159}$/);
const day = z.string().date();
const period = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const amount = z
  .number()
  .positive()
  .max(9_999_999_999.99)
  .refine((value) => Math.round(value * 100) / 100 === value);

const invoice = z.object({
  version: z.literal(1),
  id: uuid,
  account_key: opaqueKey,
  item_key: opaqueKey,
  bill_id: uuid,
  period,
  amount,
  currency: z.literal("KES"),
  bill_issued_on: day,
});

const claimFields = { token: uuid, operation: z.enum(["issue", "check"]) };
const issueEvidence = {
  status: z.literal("issued"),
  issued_on: day,
  verification_code: verificationCode.nullish(),
};

export const rentEtimsClaim = invoice
  .omit({ version: true, bill_issued_on: true })
  .extend({ ...claimFields, issued_on: day });

const invoiceProviderState = z.discriminatedUnion("status", [
  invoice.extend({ status: z.literal("pending") }),
  invoice.extend({ status: z.literal("rejected") }),
  invoice.extend({
    ...issueEvidence,
    invoice_number: invoiceNumber,
  }),
]);

const creditNote = invoice.omit({ bill_issued_on: true }).extend({
  original_invoice_number: invoiceNumber,
  original_issued_on: day,
  kind: z.enum(["partial", "full"]),
  reason: z.enum(["agreed_reduction", "supply_cancelled", "billing_error"]),
});

export const rentEtimsCreditNoteClaim = creditNote
  .omit({ version: true })
  .extend(claimFields);

const creditNoteProviderState = z.discriminatedUnion("status", [
  creditNote.extend({ status: z.literal("pending") }),
  creditNote.extend({ status: z.literal("rejected") }),
  creditNote.extend({ ...issueEvidence, note_number: invoiceNumber }),
]);

const documentReference = z.object({ id: uuid, invoice_number: invoiceNumber });
const creditNoteReference = z.object({ id: uuid, note_number: invoiceNumber });

export type RentEtimsClaim = z.infer<typeof rentEtimsClaim>;
export type RentEtimsCreditNoteClaim = z.infer<typeof rentEtimsCreditNoteClaim>;
export type RentEtimsConnector = Readonly<{ baseUrl: string; token: string }>;
type Unconfirmed = { outcome: "pending" | "review" };
export type RentEtimsResult =
  | Unconfirmed
  | {
      outcome: "issued";
      invoice_number: string;
      issued_on: string;
      verification_code: string | null;
    };
export type RentEtimsCreditNoteResult =
  | Unconfirmed
  | {
      outcome: "issued";
      note_number: string;
      issued_on: string;
      verification_code: string | null;
    };

export function isRentEtimsWorkerEnabled(worker: "invoices" | "credit_notes") {
  const flag =
    worker === "invoices"
      ? process.env.RENT_ETIMS_ENABLED
      : process.env.RENT_ETIMS_CREDIT_NOTES_ENABLED;
  return flag === "true";
}

export function getRentEtimsConnector(): RentEtimsConnector | null {
  const rawUrl = process.env.RENT_ETIMS_CONNECTOR_URL?.trim() ?? "";
  const token = process.env.RENT_ETIMS_CONNECTOR_TOKEN?.trim() ?? "";
  if (
    rawUrl.length > 512 ||
    !/^https:\/\/[A-Za-z0-9.-]+(?::443)?(?:\/[A-Za-z0-9][A-Za-z0-9._~-]*)*\/?$/i.test(
      rawUrl,
    ) ||
    !/^[A-Za-z0-9._~+/-]{16,510}={0,2}$/.test(token)
  ) {
    return null;
  }
  try {
    const url = new URL(rawUrl);
    if (
      url.hostname.length > 253 ||
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(
        url.hostname,
      ) ||
      isIP(url.hostname) ||
      /\.(?:localhost|local|internal|home\.arpa)$/.test(url.hostname)
    ) {
      return null;
    }
    return { baseUrl: url.origin + url.pathname.replace(/\/$/, ""), token };
  } catch {
    return null;
  }
}

function connectorFetch(
  config: RentEtimsConnector,
  path: string,
  init: RequestInit,
) {
  return fetch(`${config.baseUrl}${path}`, {
    ...init,
    headers: { ...init.headers, authorization: `Bearer ${config.token}` },
    redirect: "manual",
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

function discardBody(response: Response) {
  void response.body?.cancel().catch(() => undefined);
}

async function readBody(response: Response, limit: number) {
  const declared = response.headers.get("content-length");
  if (!response.body) return null;
  if (
    declared !== null &&
    (!/^\d+$/.test(declared) || Number(declared) > limit)
  ) {
    discardBody(response);
    return null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > limit) {
        void reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function reviewOrPendingStatus(status: number): Unconfirmed {
  return {
    outcome:
      status >= 500 || [404, 408, 409, 425, 429].includes(status)
        ? "pending"
        : "review",
  };
}

async function requestDocumentEvidence(
  config: RentEtimsConnector,
  path: typeof invoicePath | typeof creditNotePath,
  operation: RentEtimsClaim["operation"],
  payload: z.infer<typeof invoice> | z.infer<typeof creditNote>,
): Promise<Unconfirmed | { outcome: "received"; data: unknown }> {
  try {
    // Once reserved, recovery uses the same reference and never repeats the POST.
    const response =
      operation === "issue"
        ? await connectorFetch(config, path, {
            method: "POST",
            headers: {
              accept: "application/json",
              "content-type": "application/json",
              "idempotency-key": payload.id,
            },
            body: JSON.stringify(payload),
          })
        : await connectorFetch(config, `${path}/${payload.id}`, {
            method: "GET",
            headers: { accept: "application/json" },
          });

    if (!response.ok) {
      discardBody(response);
      return reviewOrPendingStatus(response.status);
    }
    if (response.status === 204) return { outcome: "pending" };
    if (
      !/^application\/json(?:\s*;|$)/i.test(
        response.headers.get("content-type") ?? "",
      )
    ) {
      discardBody(response);
      return { outcome: "review" };
    }
    const bytes = await readBody(response, jsonLimit);
    if (!bytes?.length) return { outcome: "review" };
    try {
      return {
        outcome: "received",
        data: JSON.parse(
          new TextDecoder("utf-8", { fatal: true }).decode(bytes),
        ),
      };
    } catch {
      return { outcome: "review" };
    }
  } catch {
    return { outcome: "pending" };
  }
}

function snapshotMatches<T extends object>(payload: T, evidence: T) {
  return (Object.keys(payload) as (keyof T)[]).every(
    (key) => payload[key] === evidence[key],
  );
}

export async function processRentEtimsInvoice(
  config: RentEtimsConnector,
  claim: RentEtimsClaim,
): Promise<RentEtimsResult> {
  const parsed = rentEtimsClaim.safeParse(claim);
  if (!parsed.success || parsed.data.issued_on > formatCivil(nairobiToday())) {
    return { outcome: "review" };
  }

  const payload = invoice.parse({
    version: 1,
    ...parsed.data,
    bill_issued_on: parsed.data.issued_on,
  });
  const response = await requestDocumentEvidence(
    config,
    invoicePath,
    parsed.data.operation,
    payload,
  );
  if (response.outcome !== "received") return response;

  const evidence = invoiceProviderState.safeParse(response.data);
  if (!evidence.success || !snapshotMatches(payload, evidence.data))
    return { outcome: "review" };
  const result = evidence.data;
  if (result.status === "pending") return { outcome: "pending" };
  if (
    result.status === "rejected" ||
    result.issued_on < payload.bill_issued_on ||
    result.issued_on > formatCivil(nairobiToday())
  )
    return { outcome: "review" };
  return {
    outcome: "issued",
    invoice_number: result.invoice_number,
    issued_on: result.issued_on,
    verification_code: result.verification_code ?? null,
  };
}

export async function processRentEtimsCreditNote(
  config: RentEtimsConnector,
  claim: RentEtimsCreditNoteClaim,
): Promise<RentEtimsCreditNoteResult> {
  const parsed = rentEtimsCreditNoteClaim.safeParse(claim);
  if (
    !parsed.success ||
    parsed.data.original_issued_on > formatCivil(nairobiToday())
  ) {
    return { outcome: "review" };
  }

  const payload = creditNote.parse({ version: 1, ...parsed.data });
  const response = await requestDocumentEvidence(
    config,
    creditNotePath,
    parsed.data.operation,
    payload,
  );
  if (response.outcome !== "received") return response;

  const evidence = creditNoteProviderState.safeParse(response.data);
  if (!evidence.success || !snapshotMatches(payload, evidence.data))
    return { outcome: "review" };
  const result = evidence.data;
  if (result.status === "pending") return { outcome: "pending" };
  if (
    result.status === "rejected" ||
    result.note_number === payload.original_invoice_number ||
    result.issued_on < payload.original_issued_on ||
    result.issued_on > formatCivil(nairobiToday())
  )
    return { outcome: "review" };
  return {
    outcome: "issued",
    note_number: result.note_number,
    issued_on: result.issued_on,
    verification_code: result.verification_code ?? null,
  };
}

async function readDocument(
  config: RentEtimsConnector,
  path: string,
  numberHeader: string,
  documentNumber: string,
): Promise<Uint8Array<ArrayBuffer> | null> {
  try {
    const response = await connectorFetch(config, path, {
      method: "GET",
      headers: { accept: "application/pdf" },
    });
    if (
      response.status !== 200 ||
      response.headers.get("content-type")?.toLowerCase() !==
        "application/pdf" ||
      response.headers.get(numberHeader) !== documentNumber
    ) {
      discardBody(response);
      return null;
    }
    const bytes = await readBody(response, pdfLimit);
    return bytes?.subarray(0, pdfSignature.length).equals(pdfSignature)
      ? Uint8Array.from(bytes)
      : null;
  } catch {
    return null;
  }
}

export async function readRentEtimsDocument(
  config: RentEtimsConnector,
  reference: z.infer<typeof documentReference>,
) {
  const parsed = documentReference.safeParse(reference);
  if (!parsed.success) return null;
  return readDocument(
    config,
    `${invoicePath}/${parsed.data.id}/document`,
    "x-rent-etims-invoice-number",
    parsed.data.invoice_number,
  );
}

export async function readRentEtimsCreditNoteDocument(
  config: RentEtimsConnector,
  reference: z.infer<typeof creditNoteReference>,
) {
  const parsed = creditNoteReference.safeParse(reference);
  if (!parsed.success) return null;
  return readDocument(
    config,
    `${creditNotePath}/${parsed.data.id}/document`,
    "x-rent-etims-credit-note-number",
    parsed.data.note_number,
  );
}
