import "server-only";

import { isIP } from "node:net";
import { z } from "zod";
import { formatCivil, nairobiToday } from "@/lib/landlord/rent-status";

const timeoutMs = 8_000;
const jsonLimit = 16_384;
const pdfLimit = 5 * 1024 * 1024;
const invoicePath = "/rent-invoices";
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

export const rentEtimsClaim = invoice
  .omit({ version: true, bill_issued_on: true })
  .extend({
    token: uuid,
    operation: z.enum(["issue", "check"]),
    issued_on: day,
  });

const providerState = z.discriminatedUnion("status", [
  invoice.extend({ status: z.literal("pending") }),
  invoice.extend({ status: z.literal("rejected") }),
  invoice.extend({
    status: z.literal("issued"),
    invoice_number: invoiceNumber,
    issued_on: day,
    verification_code: verificationCode.nullish(),
  }),
]);

const documentReference = z.object({ id: uuid, invoice_number: invoiceNumber });

export type RentEtimsClaim = z.infer<typeof rentEtimsClaim>;
export type RentEtimsConnector = Readonly<{ baseUrl: string; token: string }>;
export type RentEtimsResult =
  | { outcome: "pending" | "review" }
  | {
      outcome: "issued";
      invoice_number: string;
      issued_on: string;
      verification_code: string | null;
    };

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

function reviewOrPendingStatus(status: number): RentEtimsResult {
  return {
    outcome:
      status >= 500 || [404, 408, 409, 425, 429].includes(status)
        ? "pending"
        : "review",
  };
}

export async function processRentEtimsInvoice(
  config: RentEtimsConnector,
  claim: RentEtimsClaim,
): Promise<RentEtimsResult> {
  const parsed = rentEtimsClaim.safeParse(claim);
  if (!parsed.success || parsed.data.issued_on > formatCivil(nairobiToday())) {
    return { outcome: "review" };
  }
  const {
    id,
    account_key,
    item_key,
    bill_id,
    period,
    amount,
    currency,
    issued_on,
    operation,
  } = parsed.data;
  const payload = {
    version: 1,
    id,
    account_key,
    item_key,
    bill_id,
    period,
    amount,
    currency,
    bill_issued_on: issued_on,
  } as const;

  try {
    // Once issued, every retry of the database job only checks this stable reference.
    const response =
      operation === "issue"
        ? await connectorFetch(config, invoicePath, {
            method: "POST",
            headers: {
              accept: "application/json",
              "content-type": "application/json",
              "idempotency-key": id,
            },
            body: JSON.stringify(payload),
          })
        : await connectorFetch(config, `${invoicePath}/${id}`, {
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
    let decoded: unknown;
    try {
      decoded = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(bytes),
      );
    } catch {
      return { outcome: "review" };
    }
    const result = providerState.safeParse(decoded);
    if (!result.success) return { outcome: "review" };
    const evidence = result.data;
    const keys = Object.keys(payload) as (keyof typeof payload)[];
    if (keys.some((key) => payload[key] !== evidence[key]))
      return { outcome: "review" };
    if (evidence.status === "pending") return { outcome: "pending" };
    if (
      evidence.status === "rejected" ||
      evidence.issued_on < issued_on ||
      evidence.issued_on > formatCivil(nairobiToday())
    ) {
      return { outcome: "review" };
    }
    return {
      outcome: "issued",
      invoice_number: evidence.invoice_number,
      issued_on: evidence.issued_on,
      verification_code: evidence.verification_code ?? null,
    };
  } catch {
    return { outcome: "pending" };
  }
}

export async function readRentEtimsDocument(
  config: RentEtimsConnector,
  reference: z.infer<typeof documentReference>,
): Promise<Uint8Array<ArrayBuffer> | null> {
  const parsed = documentReference.safeParse(reference);
  if (!parsed.success) return null;
  try {
    const response = await connectorFetch(
      config,
      `${invoicePath}/${parsed.data.id}/document`,
      {
        method: "GET",
        headers: { accept: "application/pdf" },
      },
    );
    if (
      response.status !== 200 ||
      response.headers.get("content-type")?.toLowerCase() !==
        "application/pdf" ||
      response.headers.get("x-rent-etims-invoice-number") !==
        parsed.data.invoice_number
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
