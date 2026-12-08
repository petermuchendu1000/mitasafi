import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { siteUrl } from "@/lib/site/urls";

const apiOrigin = "https://api.palpluss.com/v1";
const uuid = z.string().uuid();
const referencePattern = /^[RBUD][0-9A-F]{11}$/;
export const isPalplussCollectionReference = (value: string) =>
  referencePattern.test(value);
const statuses = z.enum([
  "PENDING",
  "PROCESSING",
  "SUCCESS",
  "FAILED",
  "CANCELLED",
  "EXPIRED",
  "REVERSED",
]);

export interface PalplussCollectionConfig {
  apiKey: string;
  webhookSecret: string;
  callbackUrl: string;
  bookingChannelId: string | null;
  mode?: "test" | "live";
}

export interface PalplussStkTransaction {
  id: string;
  type: "STK";
  tenantId: string | null;
  channelId: string | null;
  reference: string | null;
  amount: number;
  currency: "KES";
  phone: string | null;
  status: z.infer<typeof statuses>;
  receipt: string | null;
  updatedAt: string | null;
  providerCheckoutId: string | null;
}

function signingKey(secret: string) {
  const encoded = secret.startsWith("whsec_") ? secret.slice(6) : "";
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(encoded) || encoded.length % 4 === 1)
    return null;
  const key = Buffer.from(encoded, "base64");
  return key.length >= 16 &&
    key.toString("base64").replace(/=+$/, "") === encoded.replace(/=+$/, "")
    ? key
    : null;
}

export function getPalplussCollectionConfig(): PalplussCollectionConfig | null {
  const apiKey = process.env.PALPLUSS_API_KEY?.trim() ?? "";
  const webhookSecret = process.env.PALPLUSS_WEBHOOK_SECRET?.trim() ?? "";
  if (
    !/^pp_(live|test)_[A-Za-z0-9]+$/.test(apiKey) ||
    !signingKey(webhookSecret)
  )
    return null;
  const mode = process.env.PALPLUSS_MODE === "test" ? "test" : "live";
  if (!apiKey.startsWith(`pp_${mode}_`)) return null;
  const callback = z
    .string()
    .url()
    .safeParse(
      process.env.PALPLUSS_CALLBACK_URL ??
        siteUrl("/api/payments/palpluss/webhook"),
    );
  if (!callback.success) return null;
  const url = new URL(callback.data);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    return null;
  const bookingChannel = uuid.safeParse(
    process.env.PALPLUSS_BOOKING_CHANNEL_ID?.trim(),
  );
  return {
    apiKey,
    webhookSecret,
    callbackUrl: url.href,
    bookingChannelId: bookingChannel.success ? bookingChannel.data : null,
    mode,
  };
}

export function normalizePalplussPhone(input: string) {
  const value = input.trim().replace(/[ ()-]/g, "");
  const local = /^(?:\+?254|0)?([17]\d{8})$/.exec(value)?.[1];
  return local ? `254${local}` : null;
}

export function isPalplussTestReceipt(receipt?: string | null) {
  return /^TEST/i.test(receipt?.trim() ?? "");
}

export function verifyPalplussWebhook(
  raw: Uint8Array,
  headers: Headers,
  secret: string,
  now = Date.now(),
) {
  const id = headers.get("webhook-id");
  const timestamp = headers.get("webhook-timestamp");
  const signatures = headers.get("webhook-signature");
  const key = signingKey(secret);
  if (
    !id ||
    !/^[\w-]{1,160}$/.test(id) ||
    !timestamp ||
    !/^\d{1,12}$/.test(timestamp) ||
    !signatures ||
    signatures.length > 512 ||
    !key
  )
    return false;
  if (Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const digest = createHmac("sha256", key)
    .update(`${id}.${timestamp}.`)
    .update(raw)
    .digest("base64");
  const expected = Buffer.from(digest);
  return signatures.split(/\s+/).some((signature) => {
    const candidate = Buffer.from(signature.slice(3), "utf8");
    return (
      signature.startsWith("v1,") &&
      candidate.length === expected.length &&
      timingSafeEqual(candidate, expected)
    );
  });
}

export async function readPalplussWireBody(
  body: ReadableStream<Uint8Array> | null,
  limit: number,
) {
  if (!body) return null;
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.length;
      if (length > limit) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

// The authenticated JSON API uses camelCase. Signed events use snake_case.
const wire = z.object({
  id: uuid.optional(),
  transactionId: uuid.optional(),
  transaction_id: uuid.optional(),
  type: z.literal("STK"),
  status: statuses,
  amount: z.number().finite().positive(),
  currency: z.literal("KES"),
  tenantId: uuid.nullish(),
  tenant_id: uuid.nullish(),
  channelId: uuid.nullish(),
  channel_id: uuid.nullish(),
  phone: z.string().max(24).nullish(),
  phone_number: z.string().max(24).nullish(),
  accountReference: z.string().max(120).nullish(),
  external_reference: z.string().max(120).nullish(),
  mpesaReceipt: z.string().max(32).nullish(),
  mpesa_receipt: z.string().max(32).nullish(),
  updatedAt: z.string().datetime({ offset: true }).nullish(),
  updated_at: z.string().datetime({ offset: true }).nullish(),
  providerCheckoutId: z.string().max(128).nullish(),
  provider_checkout_id: z.string().max(128).nullish(),
});

export function parsePalplussTransaction(
  value: unknown,
): PalplussStkTransaction | null {
  const result = wire.safeParse(value);
  if (!result.success) return null;
  const t = result.data;
  const id = t.transactionId ?? t.transaction_id ?? t.id;
  if (!id) return null;
  return {
    id,
    type: t.type,
    tenantId: t.tenantId ?? t.tenant_id ?? null,
    channelId: t.channelId ?? t.channel_id ?? null,
    reference: t.accountReference ?? t.external_reference ?? null,
    amount: t.amount,
    currency: t.currency,
    phone: normalizePalplussPhone(t.phone ?? t.phone_number ?? ""),
    status: t.status,
    receipt: t.mpesaReceipt ?? t.mpesa_receipt ?? null,
    updatedAt: t.updatedAt ?? t.updated_at ?? null,
    providerCheckoutId: t.providerCheckoutId ?? t.provider_checkout_id ?? null,
  };
}

export class PalplussApiError extends Error {
  constructor(
    public readonly definitive = false,
    public readonly status?: number,
  ) {
    super("PalPluss request was not completed.");
  }
}

async function call(
  config: PalplussCollectionConfig,
  path: string,
  init: RequestInit,
  timeout: number,
) {
  try {
    const response = await fetch(`${apiOrigin}${path}`, {
      ...init,
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(timeout),
      headers: {
        ...init.headers,
        Authorization: `Basic ${Buffer.from(`${config.apiKey}:`).toString("base64")}`,
        Accept: "application/json",
      },
    });
    const data: unknown = await response.json();
    const envelope = z
      .object({
        success: z.boolean(),
        data: z.unknown().optional(),
        livemode: z.boolean().optional(),
        error: z.object({ code: z.string() }).optional(),
      })
      .safeParse(data);
    if (!response.ok || !envelope.success || !envelope.data.success) {
      const knownRefusal =
        envelope.success &&
        !envelope.data.success &&
        envelope.data.error &&
        ([400, 401, 402, 403, 422, 429].includes(response.status) ||
          (response.status === 404 &&
            envelope.data.error.code === "CHANNEL_NOT_FOUND"));
      throw new PalplussApiError(Boolean(knownRefusal), response.status);
    }
    const metadata = z
      .object({ livemode: z.boolean().optional() })
      .safeParse(envelope.data.data);
    const simulated =
      envelope.data.livemode === false || metadata.data?.livemode === false;
    if (
      (config.mode === "live" && simulated) ||
      (config.mode === "test" && !simulated)
    )
      throw new PalplussApiError();
    return envelope.data.data;
  } catch (error) {
    if (error instanceof PalplussApiError) throw error;
    throw new PalplussApiError();
  }
}

export async function initiatePalplussStk(
  config: PalplussCollectionConfig,
  request: {
    phone: string;
    amount: number;
    reference: string;
    description: string;
    channelId: string;
    idempotencyKey: string;
  },
) {
  const { phone, amount, reference, description, channelId, idempotencyKey } =
    request;
  if (
    !referencePattern.test(reference) ||
    !uuid.safeParse(channelId).success ||
    !normalizePalplussPhone(phone) ||
    amount < 1 ||
    !Number.isFinite(amount) ||
    !description ||
    description.length > 13
  )
    throw new PalplussApiError(true);
  if (config.mode === "test") {
    try {
      const key = z
        .object({ mode: z.literal("test"), livemode: z.literal(false) })
        .safeParse(await call(config, "/api-key", { method: "GET" }, 2_000));
      if (!key.success) throw new PalplussApiError(true);
    } catch {
      // PalPluss can switch a key to live without changing its test prefix.
      throw new PalplussApiError(true);
    }
  }
  const result = parsePalplussTransaction(
    await call(
      config,
      "/payments/stk",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          phone,
          amount,
          accountReference: reference,
          transactionDesc: description,
          channelId,
          callbackUrl: config.callbackUrl,
        }),
      },
      9_000,
    ),
  );
  if (
    !result ||
    result.reference !== reference ||
    result.channelId !== channelId ||
    result.amount !== amount ||
    result.phone !== normalizePalplussPhone(phone)
  )
    throw new PalplussApiError();
  return result;
}

export async function getPalplussTransaction(
  config: PalplussCollectionConfig,
  id: string,
) {
  if (!uuid.safeParse(id).success) throw new PalplussApiError(true);
  const result = parsePalplussTransaction(
    await call(config, `/transactions/${id}`, { method: "GET" }, 3_400),
  );
  if (
    !result ||
    result.id !== id ||
    (config.mode === "live" && isPalplussTestReceipt(result.receipt))
  )
    throw new PalplussApiError();
  return result;
}

export async function findPalplussTransaction(
  config: PalplussCollectionConfig,
  reference: string,
  channelId: string,
) {
  if (!referencePattern.test(reference) || !uuid.safeParse(channelId).success)
    return null;
  const query = new URLSearchParams({
    type: "STK",
    q: reference,
    channelId,
    limit: "30",
  });
  const collection = z
    .object({
      items: z.array(z.unknown()).max(100),
      nextCursor: z.string().nullish(),
    })
    .safeParse(
      await call(config, `/transactions?${query}`, { method: "GET" }, 3_400),
    );
  if (!collection.success || collection.data.nextCursor) return null;
  const matching = collection.data.items
    .map(parsePalplussTransaction)
    .filter((transaction) => transaction?.reference === reference);
  return matching.length === 1 && matching[0]
    ? getPalplussTransaction(config, matching[0].id)
    : null;
}
