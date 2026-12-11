import "server-only";

import { z } from "zod";
import {
  refundEvidenceAmount,
  refundEvidenceId,
  refundEvidencePhone,
  refundEvidenceReceipt,
  refundEvidenceTimestamp,
} from "./deposit-refund-evidence";
import {
  openPalplussDepositRefundRead,
  palplussRefundField,
} from "./palpluss-deposit-refund-read";
import { scanPalplussRefundReference } from "./palpluss-deposit-refund-discovery";
import { palplussTimestampMicros } from "./palpluss-wire";

const pageLimit = 5;
const pageSize = 100;
const time = refundEvidenceTimestamp.refine((value) => !/\.\d{7}/.test(value));

const transaction = z.object({
  transactionId: refundEvidenceId.nullish(),
  transaction_id: refundEvidenceId.nullish(),
  tenantId: refundEvidenceId.nullish(),
  tenant_id: refundEvidenceId.nullish(),
  type: z.literal("B2C"),
  status: z.string().max(32),
  amount: refundEvidenceAmount,
  currency: z.literal("KES"),
  reference: z.string().max(120).nullish(),
  accountReference: z.string().max(120).nullish(),
  external_reference: z.string().max(120).nullish(),
  channelId: refundEvidenceId.nullish(),
  channel_id: refundEvidenceId.nullish(),
  phone: refundEvidencePhone.nullish(),
  phone_number: refundEvidencePhone.nullish(),
  mpesaReceipt: refundEvidenceReceipt.nullish(),
  mpesa_receipt: refundEvidenceReceipt.nullish(),
  createdAt: time.nullish(),
  created_at: time.nullish(),
  updatedAt: time.nullish(),
  updated_at: time.nullish(),
  livemode: z.literal(true).optional(),
});

const walletEntry = z.object({
  id: refundEvidenceId,
  channelId: refundEvidenceId.nullish(),
  channel_id: refundEvidenceId.nullish(),
  transactionId: refundEvidenceId.nullish(),
  transaction_id: refundEvidenceId.nullish(),
  tenantId: refundEvidenceId.nullish(),
  tenant_id: refundEvidenceId.nullish(),
  wallet: z.string().max(15),
  direction: z.string().max(10),
  entryType: z.string().max(100),
  currency: z.string().max(3),
  amount: z.number().finite(),
  createdAt: time,
  livemode: z.literal(true).optional(),
});
const cursor = z.string().min(1).max(512).nullish();
const history = z.object({
  items: z.array(walletEntry).max(pageSize),
  nextCursor: cursor,
  next_cursor: cursor,
  livemode: z.literal(true).optional(),
});

type Reader = NonNullable<
  Awaited<ReturnType<typeof openPalplussDepositRefundRead>>
>;

type PayoutReference = {
  merchantId: string;
  channelId: string;
  reference: string;
  amount: number;
  startedAt: string;
  transactionId: string | null;
};

type ProviderPayoutProof = {
  merchant_id: string;
  transaction_id: string;
  reference: string;
  amount: number;
  currency: "KES";
  phone: string;
  created_at: string;
  occurred_at: string;
  debit_id: string;
  debit_at: string;
} & (
  | { status: "SUCCESS"; receipt: string }
  | {
      status: "REVERSED" | "FAILED" | "TIMEOUT";
      receipt: string | null;
      credit_id: string;
      credit_at: string;
    }
);

export type ProviderPayoutEvidenceResult =
  | { outcome: "deferred" | "review" }
  | { outcome: "completed" | "returned"; proof: ProviderPayoutProof };

type LegResult =
  | { state: "missing" | "invalid" | "unavailable" }
  | { state: "matched"; entry: z.infer<typeof walletEntry> };

async function readWalletLeg(
  reader: Reader,
  wanted: PayoutReference & { transactionId: string; createdAt: string },
  category: "payout" | "refund",
): Promise<LegResult> {
  const filters = new URLSearchParams({
    wallet: "b2c",
    category,
    limit: String(pageSize),
  });
  const visited = new Set<string>();
  const earliestLeg = palplussTimestampMicros(wanted.createdAt);
  let lastEntryTime = Infinity;
  let match: z.infer<typeof walletEntry> | undefined;

  for (let page = 0; page < pageLimit; page++) {
    const fetched = await reader.get(`/wallets/history?${filters}`);
    if (fetched === null) return { state: "unavailable" };
    const result = history.safeParse(fetched);
    if (!result.success) return { state: "invalid" };

    for (const row of result.data.items) {
      const entryTime = palplussTimestampMicros(row.createdAt);
      if (entryTime > lastEntryTime) return { state: "invalid" };
      lastEntryTime = entryTime;
      if (
        row.transactionId !== wanted.transactionId &&
        row.transaction_id !== wanted.transactionId
      )
        continue;
      const transactionId = palplussRefundField(
        row.transactionId,
        row.transaction_id,
      );
      const merchant = palplussRefundField(row.tenantId, row.tenant_id);
      const expectedLeg =
        category === "payout"
          ? row.entryType === "B2C_WITHDRAWAL" && row.direction === "DEBIT"
          : (row.entryType === "B2C_REVERSAL" ||
              row.entryType === "B2C_WITHDRAWAL_REVERSAL") &&
            row.direction === "CREDIT";
      if (
        match ||
        entryTime < earliestLeg ||
        !expectedLeg ||
        transactionId !== wanted.transactionId ||
        row.wallet !== "b2c" ||
        row.currency !== "KES" ||
        row.amount !== wanted.amount ||
        [row.channelId, row.channel_id].some(
          (value) => value != null && value !== wanted.channelId,
        ) ||
        ((row.tenantId || row.tenant_id) && merchant !== wanted.merchantId)
      )
        return { state: "invalid" };
      match = row;
    }

    const { nextCursor, next_cursor } = result.data;
    if (
      (nextCursor === undefined && next_cursor === undefined) ||
      (nextCursor !== undefined &&
        next_cursor !== undefined &&
        nextCursor !== next_cursor)
    )
      return { state: "invalid" };
    const next = nextCursor ?? next_cursor;
    if (next && (visited.has(next) || result.data.items.length === 0))
      return { state: "invalid" };
    // History is newest-first. Read every entry at the transaction timestamp,
    // even if a cursor splits equal timestamps across multiple pages.
    if (!next || lastEntryTime < earliestLeg)
      return match ? { state: "matched", entry: match } : { state: "missing" };
    visited.add(next);
    filters.set("cursor", next);
  }
  return { state: "unavailable" };
}

export async function verifyProviderPayout({
  apiKey,
  readKeyId,
  getSignedReceipt,
  fetcher = fetch,
  ...wanted
}: PayoutReference & {
  apiKey: string;
  readKeyId: string;
  getSignedReceipt?: (
    transactionId: string,
  ) => Promise<{ receipt: string | null; conflict: boolean }>;
  fetcher?: typeof fetch;
}): Promise<ProviderPayoutEvidenceResult> {
  if (!time.safeParse(wanted.startedAt).success) return { outcome: "review" };
  const reader = await openPalplussDepositRefundRead(
    apiKey,
    fetcher,
    readKeyId,
  );
  if (!reader) return { outcome: "deferred" };

  let transactionId = wanted.transactionId;
  if (!transactionId) {
    const match = await scanPalplussRefundReference(
      reader.get,
      wanted,
      wanted.startedAt,
    );
    if (match.state !== "found")
      return { outcome: match.state === "review" ? "review" : "deferred" };
    transactionId = match.transactionId;
  }

  const response = await reader.get(`/transactions/${transactionId}`);
  if (response === null) return { outcome: "deferred" };
  const verified = transaction.safeParse(response);
  if (!verified.success) return { outcome: "review" };

  const row = verified.data;
  const phone = palplussRefundField(row.phone, row.phone_number);
  const createdAt = palplussRefundField(row.createdAt, row.created_at);
  const occurredAt = palplussRefundField(row.updatedAt, row.updated_at);
  if (
    palplussRefundField(row.transactionId, row.transaction_id) !==
      transactionId ||
    palplussRefundField(row.tenantId, row.tenant_id) !== wanted.merchantId ||
    palplussRefundField(
      row.reference,
      row.accountReference,
      row.external_reference,
    ) !== wanted.reference ||
    row.amount !== wanted.amount ||
    [row.channelId, row.channel_id].some(
      (value) => value != null && value !== wanted.channelId,
    ) ||
    !phone ||
    !createdAt ||
    !occurredAt ||
    palplussTimestampMicros(createdAt) <
      palplussTimestampMicros(wanted.startedAt) ||
    palplussTimestampMicros(occurredAt) < palplussTimestampMicros(createdAt)
  )
    return { outcome: "review" };
  if (row.status === "PENDING" || row.status === "PROCESSING")
    return { outcome: "deferred" };
  if (
    row.status !== "SUCCESS" &&
    row.status !== "REVERSED" &&
    row.status !== "FAILED" &&
    row.status !== "TIMEOUT"
  )
    return { outcome: "review" };

  const apiReceipt = palplussRefundField(row.mpesaReceipt, row.mpesa_receipt);
  if (!apiReceipt && (row.mpesaReceipt || row.mpesa_receipt))
    return { outcome: "review" };

  let receipt = apiReceipt;
  if (getSignedReceipt) {
    const signed = await getSignedReceipt(transactionId).catch(() => null);
    if (!signed) return { outcome: "deferred" };
    if (
      signed.conflict ||
      (apiReceipt && signed.receipt && apiReceipt !== signed.receipt)
    )
      return { outcome: "review" };
    receipt ??= signed.receipt;
  }
  if (row.status === "SUCCESS" && !receipt) return { outcome: "review" };

  const expected = { ...wanted, transactionId, createdAt };
  const [debit, credit] = await Promise.all([
    readWalletLeg(reader, expected, "payout"),
    row.status !== "SUCCESS" ? readWalletLeg(reader, expected, "refund") : null,
  ]);
  if (debit.state === "invalid" || credit?.state === "invalid")
    return { outcome: "review" };
  if (debit.state !== "matched" || (credit && credit.state !== "matched"))
    return { outcome: "deferred" };
  if (
    credit &&
    (debit.entry.id === credit.entry.id ||
      palplussTimestampMicros(credit.entry.createdAt) <
        palplussTimestampMicros(debit.entry.createdAt))
  )
    return { outcome: "review" };
  if (!(await reader.stillReadOnly())) return { outcome: "deferred" };

  const proof = {
    merchant_id: wanted.merchantId,
    transaction_id: transactionId,
    reference: wanted.reference,
    amount: wanted.amount,
    currency: row.currency,
    phone,
    created_at: createdAt,
    occurred_at: occurredAt,
    debit_id: debit.entry.id,
    debit_at: debit.entry.createdAt,
  };
  if (row.status === "SUCCESS" && receipt)
    return {
      outcome: "completed",
      proof: { ...proof, status: row.status, receipt },
    };
  if (row.status !== "SUCCESS" && credit)
    return {
      outcome: "returned",
      proof: {
        ...proof,
        status: row.status,
        receipt,
        credit_id: credit.entry.id,
        credit_at: credit.entry.createdAt,
      },
    };
  return { outcome: "review" };
}
