import { isIP } from "node:net";
import { z } from "zod";
import {
  decodeDepositRefundEvidenceSecret,
  depositRefundEvidence,
  depositRefundEvidenceMaxBytes,
  depositRefundEvidencePath,
  depositRefundEvidenceSignature,
  refundEvidenceAmount,
  refundEvidenceId,
  refundEvidencePhone,
  refundEvidenceReceipt,
  refundEvidenceReference,
  refundEvidenceTimestamp,
} from "./deposit-refund-evidence";
import { readPalplussWireBody } from "./palpluss-wire";

const apiOrigin = "https://api.palpluss.com/v1";
const timeoutMs = 10_000;
const pageLimit = 5;
const pageSize = 100;
const responseBytes = 128_000;

const request = z.object({
  authorizationId: refundEvidenceId,
  merchantId: refundEvidenceId,
  transactionId: refundEvidenceId,
  status: z.enum(["SUCCESS", "REVERSED"]),
  originalReceipt: refundEvidenceReceipt.optional(),
});
const readKey = z.object({
  id: refundEvidenceId,
  kind: z.literal("MCP"),
  mode: z.literal("live"),
  livemode: z.literal(true),
  scopes: z
    .array(z.enum(["transactions:read", "wallets:read"]))
    .length(2)
    .refine((scopes) => new Set(scopes).size === 2),
});
const transactionResponse = z.object({
  transactionId: refundEvidenceId.nullish(),
  transaction_id: refundEvidenceId.nullish(),
  tenantId: refundEvidenceId.nullish(),
  tenant_id: refundEvidenceId.nullish(),
  type: z.literal("B2C"),
  status: z.enum(["SUCCESS", "REVERSED"]),
  reference: refundEvidenceReference.nullish(),
  accountReference: refundEvidenceReference.nullish(),
  external_reference: refundEvidenceReference.nullish(),
  phone: refundEvidencePhone.nullish(),
  phone_number: refundEvidencePhone.nullish(),
  mpesaReceipt: refundEvidenceReceipt.nullish(),
  mpesa_receipt: refundEvidenceReceipt.nullish(),
  updatedAt: refundEvidenceTimestamp.nullish(),
  updated_at: refundEvidenceTimestamp.nullish(),
  amount: refundEvidenceAmount,
  currency: z.literal("KES"),
  livemode: z.literal(true).optional(),
});
const history = z.object({
  items: z
    .array(
      z.object({
        id: refundEvidenceId,
        transactionId: refundEvidenceId.nullish(),
        wallet: z.string().max(15),
        direction: z.string().max(10),
        entryType: z.string().max(100),
        currency: z.string().max(3),
        amount: z.number().finite(),
        createdAt: refundEvidenceTimestamp,
        livemode: z.literal(true).optional(),
      }),
    )
    .max(pageSize),
  nextCursor: z.string().max(512).nullish(),
  livemode: z.literal(true).optional(),
});
const envelope = z.object({
  success: z.literal(true),
  data: z.unknown(),
  livemode: z.literal(true).optional(),
});

function agree(...values: (string | null | undefined)[]) {
  const known = new Set(
    values.filter((value): value is string => value != null),
  );
  return known.size === 1 ? [...known][0] : null;
}

/** Read-only reference for an isolated connector. The application never calls it. */
export async function verifyPalplussDepositRefund({
  apiKey,
  evidenceRequest,
  fetcher = fetch,
}: {
  apiKey: string;
  evidenceRequest: z.input<typeof request>;
  fetcher?: typeof fetch;
}) {
  const parsed = request.safeParse(evidenceRequest);
  if (!parsed.success || !/^[A-Za-z0-9._-]{20,200}$/.test(apiKey)) return null;
  const wanted = parsed.data;
  const reference = `DF-${wanted.authorizationId}`;
  const signal = AbortSignal.timeout(timeoutMs);

  async function get(path: string) {
    const response = await fetcher(`${apiOrigin}${path}`, {
      method: "GET",
      headers: {
        Authorization: `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`,
        Accept: "application/json",
      },
      signal,
      cache: "no-store",
      redirect: "error",
    });
    if (
      !response.ok ||
      response.headers.get("X-PalPluss-Livemode")?.toLowerCase() === "false"
    )
      return null;
    const body = await readPalplussWireBody(response.body, responseBytes);
    if (!body?.length) return null;
    const framed = envelope.safeParse(
      JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)),
    );
    return framed.success ? framed.data.data : null;
  }

  try {
    const initialKey = readKey.safeParse(await get("/api-key"));
    if (!initialKey.success) return null;
    const verified = transactionResponse.safeParse(
      await get(`/transactions/${wanted.transactionId}`),
    );
    if (!verified.success) return null;
    const record = verified.data;
    const providerReceipt = agree(
      record.mpesaReceipt,
      record.mpesa_receipt,
      wanted.originalReceipt,
    );
    const reportedReceipt = agree(record.mpesaReceipt, record.mpesa_receipt);
    const occurredAt = agree(record.updatedAt, record.updated_at);
    const phone = agree(record.phone, record.phone_number);
    if (
      agree(record.transactionId, record.transaction_id) !==
        wanted.transactionId ||
      agree(record.tenantId, record.tenant_id) !== wanted.merchantId ||
      agree(
        record.reference,
        record.accountReference,
        record.external_reference,
      ) !== reference ||
      record.status !== wanted.status ||
      !providerReceipt ||
      !occurredAt ||
      !phone ||
      (wanted.status === "SUCCESS" && !reportedReceipt)
    )
      return null;

    const reversed = wanted.status === "REVERSED";
    const filters = new URLSearchParams({
      wallet: "b2c",
      category: reversed ? "refund" : "payout",
      limit: String(pageSize),
    });
    const seen = new Set<string>();
    for (let page = 0; page < pageLimit; page++) {
      const wallet = history.safeParse(
        await get(`/wallets/history?${filters}`),
      );
      if (!wallet.success) return null;
      const matches = wallet.data.items.filter(
        (entry) =>
          entry.transactionId === wanted.transactionId &&
          entry.wallet === "b2c" &&
          entry.currency === record.currency &&
          (reversed
            ? entry.direction === "CREDIT" &&
              /^[A-Z0-9_]+_REVERSAL$/.test(entry.entryType)
            : entry.direction === "DEBIT" &&
              entry.entryType === "B2C_WITHDRAWAL"),
      );
      if (matches.length > 1) return null;
      const match = matches[0];
      if (match) {
        if (match.amount !== record.amount) return null;
        const finalKey = readKey.safeParse(await get("/api-key"));
        if (!finalKey.success || finalKey.data.id !== initialKey.data.id)
          return null;
        const result = depositRefundEvidence.safeParse({
          authorizationId: wanted.authorizationId,
          eventId: `palpluss:${wanted.transactionId}:${wanted.status}`,
          transaction: {
            id: wanted.transactionId,
            merchantId: wanted.merchantId,
            type: "B2C",
            status: wanted.status,
            reference,
            amount: record.amount,
            currency: record.currency,
            phone,
            receipt: providerReceipt,
            occurredAt,
            livemode: true,
          },
          wallet: {
            id: match.id,
            transactionId: wanted.transactionId,
            merchantId: wanted.merchantId,
            wallet: "b2c",
            entryType: reversed ? "B2C_REVERSAL" : "B2C_WITHDRAWAL",
            direction: match.direction,
            amount: match.amount,
            currency: match.currency,
            occurredAt: match.createdAt,
            livemode: true,
          },
        });
        return result.success ? result.data : null;
      }
      const next = wallet.data.nextCursor;
      if (!next || seen.has(next)) return null;
      seen.add(next);
      filters.set("cursor", next);
    }
  } catch {
    return null;
  }
  return null;
}

function evidenceDestination(value: string) {
  try {
    const url = new URL(value);
    const hostname = url.hostname.replace(/\.$/, "");
    return url.protocol === "https:" &&
      url.pathname === depositRefundEvidencePath &&
      !url.port &&
      !url.search &&
      !url.hash &&
      !url.username &&
      !url.password &&
      hostname.includes(".") &&
      !isIP(hostname) &&
      !/(^|\.)palpluss\.com$/.test(hostname)
      ? url.href
      : null;
  } catch {
    return null;
  }
}

export type DepositRefundEvidenceDelivery =
  | "delivered"
  | "review"
  | "retry"
  | "blocked"
  | "unverified";

/** Run in an isolated connector. ingestUrl and both credentials are operator configuration. */
export async function deliverPalplussDepositRefundEvidence({
  ingestUrl,
  signingSecret,
  apiKey,
  evidenceRequest,
  fetcher = fetch,
}: {
  ingestUrl: string;
  signingSecret: string;
  apiKey: string;
  evidenceRequest: z.input<typeof request>;
  fetcher?: typeof fetch;
}): Promise<DepositRefundEvidenceDelivery> {
  const url = evidenceDestination(ingestUrl);
  const secret = decodeDepositRefundEvidenceSecret(signingSecret);
  if (!url || !secret) return "blocked";
  const proof = await verifyPalplussDepositRefund({
    apiKey,
    evidenceRequest,
    fetcher,
  });
  if (!proof) return "unverified";
  const body = JSON.stringify(proof);
  const raw = Buffer.from(body, "utf8");
  if (raw.length > depositRefundEvidenceMaxBytes) return "blocked";
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = depositRefundEvidenceSignature(
    secret,
    timestamp,
    raw,
  ).toString("hex");
  try {
    const response = await fetcher(url, {
      method: "POST",
      body,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
      headers: {
        "Content-Type": "application/json",
        "X-Deposit-Refund-Timestamp": timestamp,
        "X-Deposit-Refund-Signature": `v1=${signature}`,
      },
    });
    if (response.status === 204) return "delivered";
    if (response.status === 202) return "review";
    return response.status === 429 || response.status >= 500
      ? "retry"
      : "blocked";
  } catch {
    return "retry";
  }
}
