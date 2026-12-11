import { z } from "zod";
import { refundEvidenceId } from "./deposit-refund-evidence";
import { readPalplussWireBody } from "./palpluss-wire";

const apiOrigin = "https://api.palpluss.com/v1";
const timeoutMs = 10_000;
const responseBytes = 128_000;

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
const envelope = z.object({
  success: z.literal(true),
  data: z.unknown(),
  livemode: z.literal(true).optional(),
});

export async function openPalplussDepositRefundRead(
  apiKey: string,
  fetcher: typeof fetch,
  expectedKeyId?: string,
) {
  if (!/^[A-Za-z0-9._-]{20,200}$/.test(apiKey)) return null;
  const signal = AbortSignal.timeout(timeoutMs);
  const credentials = `Basic ${Buffer.from(`${apiKey}:`).toString("base64")}`;

  async function get(
    path:
      | `/api-key`
      | `/transactions/${string}`
      | `/transactions?${string}`
      | `/wallets/history?${string}`,
  ) {
    try {
      if (signal.aborted) return null;
      const response = await fetcher(`${apiOrigin}${path}`, {
        method: "GET",
        headers: { Authorization: credentials, Accept: "application/json" },
        signal,
        cache: "no-store",
        redirect: "error",
      });
      const liveHeader = response.headers.get("X-PalPluss-Livemode");
      if (
        !response.ok ||
        (liveHeader !== null && liveHeader.toLowerCase() !== "true")
      )
        return null;
      const body = await readPalplussWireBody(response.body, responseBytes);
      if (!body?.length || signal.aborted) return null;
      const framed = envelope.safeParse(
        JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)),
      );
      return framed.success ? framed.data.data : null;
    } catch {
      return null;
    }
  }

  const initial = readKey.safeParse(await get("/api-key"));
  if (!initial.success || (expectedKeyId && initial.data.id !== expectedKeyId))
    return null;

  return {
    get,
    async stillReadOnly() {
      const final = readKey.safeParse(await get("/api-key"));
      return final.success && final.data.id === initial.data.id;
    },
  };
}

export function palplussRefundField(...values: (string | null | undefined)[]) {
  const known = new Set(
    values.filter((value): value is string => value != null),
  );
  return known.size === 1 ? [...known][0] : null;
}
