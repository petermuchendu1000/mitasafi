import { z } from "zod";
import {
  refundEvidenceAmount,
  refundEvidenceId,
  refundEvidenceTimestamp,
} from "./deposit-refund-evidence";
import {
  openPalplussDepositRefundRead,
  palplussRefundField,
} from "./palpluss-deposit-refund-read";
import { palplussRefundHasExplicitNullReceipt } from "./palpluss-deposit-refund-return";
import { palplussTimestampMicros } from "./palpluss-wire";

const pageLimit = 5;
const pageSize = 100;
const clockToleranceMicros = 2 * 60 * 1_000_000;
const preciseTime = refundEvidenceTimestamp.refine(
  (value) => !/\.\d{7}/.test(value),
);
const listTime = z.object({
  createdAt: preciseTime.nullish(),
  created_at: preciseTime.nullish(),
});
const providerReference = z.string().max(120).nullish();
const identity = z.object({
  type: z.literal("B2C"),
  transactionId: refundEvidenceId.nullish(),
  transaction_id: refundEvidenceId.nullish(),
  tenantId: refundEvidenceId.nullish(),
  tenant_id: refundEvidenceId.nullish(),
  reference: providerReference,
  accountReference: providerReference,
  external_reference: providerReference,
  livemode: z.literal(true).optional(),
});
const listRow = identity.extend({
  amount: z.number().finite(),
  currency: z.string().max(3),
  createdAt: z.unknown(),
  created_at: z.unknown(),
});
const cursor = z.string().min(1).max(512).nullish();
const listPage = z.object({
  items: z.array(listRow).max(pageSize),
  nextCursor: cursor,
  next_cursor: cursor,
  overview: z.object({ total: z.number().int().nonnegative() }).optional(),
  livemode: z.literal(true).optional(),
});
const detail = listRow.extend({
  status: z.string().min(1).max(30),
  mpesaReceipt: z.unknown().optional(),
  mpesa_receipt: z.unknown().optional(),
});

type Row = z.infer<typeof listRow>;
const transactionIdOf = (row: Row) =>
  palplussRefundField(row.transactionId, row.transaction_id);
const referencesOf = (row: Row) =>
  [row.reference, row.accountReference, row.external_reference] as const;
const merchantOf = (row: Row) =>
  palplussRefundField(row.tenantId, row.tenant_id);

const input = z.object({
  reference: z
    .string()
    .startsWith("DF-")
    .refine((value) => refundEvidenceId.safeParse(value.slice(3)).success),
  merchantId: refundEvidenceId,
  transactionId: refundEvidenceId.optional(),
  amount: refundEvidenceAmount,
});

export type PalplussDepositRefundDiscovery =
  | { state: "not_found" | "pending" | "review" | "unavailable" }
  | {
      state: "terminal";
      transactionId: string;
      status: "SUCCESS" | "REVERSED";
      returnCandidate?: true;
    };

export async function scanPalplussRefundReference(
  get: (path: `/transactions?${string}`) => Promise<unknown>,
  wanted: Pick<z.infer<typeof input>, "reference" | "merchantId" | "amount">,
  earliestAt?: string,
): Promise<
  | { state: "found"; transactionId: string }
  | { state: "not_found" | "review" | "unavailable" }
> {
  if (earliestAt !== undefined && !preciseTime.safeParse(earliestAt).success)
    return { state: "unavailable" };
  const cutoff =
    earliestAt === undefined
      ? null
      : palplussTimestampMicros(earliestAt) - clockToleranceMicros;
  const query = new URLSearchParams({ type: "B2C", limit: String(pageSize) });
  const seen = new Set<string>();
  let matchedId: string | null = null;
  let lastTime = Infinity;
  let scanned = 0;
  let total: number | undefined;

  for (let page = 0; page < pageLimit; page++) {
    const list = listPage.safeParse(await get(`/transactions?${query}`));
    if (!list.success) return { state: "unavailable" };
    const { items, nextCursor, next_cursor, overview } = list.data;
    if (
      (nextCursor === undefined && next_cursor === undefined) ||
      (nextCursor !== undefined &&
        next_cursor !== undefined &&
        nextCursor !== next_cursor)
    )
      return { state: "unavailable" };
    scanned += items.length;
    if (overview) {
      if (total !== undefined && overview.total !== total)
        return { state: "unavailable" };
      total = overview.total;
    }

    for (const candidate of items) {
      if (cutoff !== null) {
        const timestamp = listTime.safeParse(candidate);
        if (!timestamp.success) return { state: "unavailable" };
        const value = palplussRefundField(
          timestamp.data.createdAt,
          timestamp.data.created_at,
        );
        if (!value) return { state: "unavailable" };
        const created = palplussTimestampMicros(value);
        if (created > lastTime) return { state: "unavailable" };
        lastTime = created;
      }
      const references = referencesOf(candidate);
      if (references.every((value) => value === undefined))
        return { state: "unavailable" };
      if (!references.includes(wanted.reference)) continue;
      const id = transactionIdOf(candidate);
      const merchant = merchantOf(candidate);
      if (
        matchedId ||
        !id ||
        palplussRefundField(...references) !== wanted.reference ||
        ((candidate.tenantId || candidate.tenant_id) &&
          merchant !== wanted.merchantId) ||
        candidate.amount !== wanted.amount ||
        candidate.currency !== "KES"
      )
        return { state: "review" };
      matchedId = id;
    }

    const next = nextCursor === undefined ? next_cursor : nextCursor;
    if (
      next !== null &&
      (!next || seen.has(next) || (cutoff !== null && items.length === 0))
    )
      return { state: "unavailable" };
    if (next === null || (cutoff !== null && lastTime < cutoff)) {
      if (next === null && total !== undefined && scanned !== total)
        return { state: "unavailable" };
      return matchedId
        ? { state: "found", transactionId: matchedId }
        : { state: "not_found" };
    }
    if (!next) return { state: "unavailable" };
    seen.add(next);
    query.set("cursor", next);
  }

  return { state: "unavailable" };
}

export async function discoverPalplussDepositRefund({
  apiKey,
  fetcher = fetch,
  ...options
}: z.input<typeof input> & {
  apiKey: string;
  fetcher?: typeof fetch;
}): Promise<PalplussDepositRefundDiscovery> {
  const parsed = input.safeParse(options);
  if (!parsed.success) return { state: "unavailable" };
  const wanted = parsed.data;
  const reader = await openPalplussDepositRefundRead(apiKey, fetcher);
  if (!reader) return { state: "unavailable" };

  // The vendor only specifies cursor and type filters here. A complete scan can
  // rule out a second payout with the same reference, including the wrong amount.
  const match = wanted.transactionId
    ? { state: "found" as const, transactionId: wanted.transactionId }
    : await scanPalplussRefundReference(reader.get, wanted);
  if (match.state !== "found") {
    if (match.state === "not_found" && !(await reader.stillReadOnly()))
      return { state: "unavailable" };
    return match;
  }

  const response = await reader.get(`/transactions/${match.transactionId}`);
  if (response === null) return { state: "unavailable" };
  const confirmed = detail.safeParse(response);
  if (!confirmed.success) return { state: "review" };
  const row = confirmed.data;
  if (
    transactionIdOf(row) !== match.transactionId ||
    merchantOf(row) !== wanted.merchantId ||
    palplussRefundField(...referencesOf(row)) !== wanted.reference ||
    row.amount !== wanted.amount ||
    row.currency !== "KES"
  )
    return { state: "review" };
  if (!(await reader.stillReadOnly())) return { state: "unavailable" };

  switch (row.status) {
    case "SUCCESS":
    case "REVERSED":
      return {
        state: "terminal",
        transactionId: match.transactionId,
        status: row.status,
        ...(row.status === "REVERSED" &&
          palplussRefundHasExplicitNullReceipt(row) && {
            returnCandidate: true as const,
          }),
      };
    case "PENDING":
    case "PROCESSING":
    case "PENDING_APPROVAL":
      return { state: "pending" };
    default:
      return { state: "review" };
  }
}
