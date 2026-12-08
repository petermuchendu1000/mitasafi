import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { formatCivil, nairobiToday } from "@/lib/landlord/rent-status";
import { readPalplussWireBody } from "@/lib/payments/palpluss";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";

const maxBodyBytes = 2048;
const maxClockSkewSeconds = 300;
const sourceIdSchema = z
  .string()
  .uuid()
  .refine((id) => id === id.toLowerCase());
const scope = z.object({ sourceId: sourceIdSchema });
const entry = scope
  .extend({
    externalId: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/),
    postedOn: z
      .string()
      .date()
      .refine((date) => date <= formatCivil(nairobiToday())),
    amount: z
      .number()
      .finite()
      .min(0.01)
      .max(9_999_999_999.99)
      .refine((amount) => amount === Number(amount.toFixed(2))),
    currency: z.literal("KES"),
    receipt: z
      .string()
      .trim()
      .regex(/^(?=.*[A-Za-z])[A-Za-z0-9]{10}$/)
      .optional(),
  })
  .strict();
const resultSchema = z.object({
  outcome: z.enum(["accepted", "duplicate", "conflict", "unavailable"]),
});

function configuredKeys() {
  const raw = process.env.RENT_SETTLEMENT_FEED_KEYS;
  if (!raw || raw.length > 48_000) return null;
  try {
    const record = z.record(sourceIdSchema, z.string()).parse(JSON.parse(raw));
    const keys = new Map<string, Buffer>();
    const used = new Set<string>();
    for (const [id, encoded] of Object.entries(record)) {
      if (!/^[A-Za-z0-9+/]{43}=?$/.test(encoded)) return null;
      const key = Buffer.from(encoded, "base64");
      const canonical = key.toString("base64");
      if (
        key.length !== 32 ||
        (encoded !== canonical && encoded !== canonical.slice(0, -1)) ||
        used.has(canonical)
      )
        return null;
      keys.set(id, key);
      used.add(canonical);
    }
    return keys.size ? keys : null;
  } catch {
    return null;
  }
}

function fresh(timestamp: string) {
  return (
    /^[1-9][0-9]{0,12}$/.test(timestamp) &&
    Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) <=
      maxClockSkewSeconds
  );
}

function fail(status: number, code: string) {
  return Response.json(
    { code },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const contentType = request.headers.get("content-type") ?? "";
  if (
    url.search ||
    url.hash ||
    url.username ||
    url.password ||
    !/^application\/json(?:\s*;\s*charset\s*=\s*(?:utf-8|"utf-8"))?$/i.test(
      contentType,
    )
  ) {
    return fail(400, "invalid_request");
  }

  const timestamp = request.headers.get("x-rent-settlement-timestamp") ?? "";
  const signature = /^v1=([0-9a-f]{64})$/.exec(
    request.headers.get("x-rent-settlement-signature") ?? "",
  )?.[1];
  if (!signature || !fresh(timestamp)) return fail(401, "invalid_signature");
  const keys = configuredKeys();
  if (!keys) return fail(503, "feed_unavailable");

  const raw = await readPalplussWireBody(request.body, maxBodyBytes);
  if (!raw?.length) return fail(400, "invalid_request");
  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw));
  } catch {
    return fail(400, "invalid_request");
  }

  const source = scope.safeParse(payload);
  if (!source.success) return fail(400, "invalid_request");
  const key = keys.get(source.data.sourceId);
  if (!key || !fresh(timestamp)) return fail(401, "invalid_signature");
  const expected = createHmac("sha256", key)
    .update(`v1.${timestamp}.`)
    .update(raw)
    .digest();
  if (!timingSafeEqual(expected, Buffer.from(signature, "hex")))
    return fail(401, "invalid_signature");

  const parsed = entry.safeParse(payload);
  if (!parsed.success) return fail(400, "invalid_request");
  const { sourceId, externalId, postedOn, amount, currency, receipt } =
    parsed.data;
  try {
    const { data, error } = await createAdminClient()
      .rpc("ingest_rent_settlement_entry", {
        p_source_id: sourceId,
        p_external_id: externalId,
        p_posted_on: postedOn,
        p_amount: amount,
        p_currency: currency,
        ...(receipt && { p_receipt: receipt.toUpperCase() }),
      })
      .abortSignal(AbortSignal.timeout(5_000));
    const result = resultSchema.safeParse(data);
    if (error || !result.success) return fail(503, "feed_unavailable");

    switch (result.data.outcome) {
      case "accepted":
      case "duplicate":
        return new Response(null, {
          status: 204,
          headers: { "Cache-Control": "no-store" },
        });
      case "conflict":
        return fail(409, "entry_conflict");
      case "unavailable":
        return fail(404, "source_unavailable");
    }
  } catch {
    return fail(503, "feed_unavailable");
  }
}
