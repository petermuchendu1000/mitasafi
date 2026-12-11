import { z } from "zod";
import {
  refundEvidenceAmount,
  refundEvidenceId,
  refundEvidencePhone,
  refundEvidenceReference,
  refundEvidenceTimestamp,
} from "./deposit-refund-evidence";
import {
  openPalplussDepositRefundRead,
  palplussRefundField,
} from "./palpluss-deposit-refund-read";

const pageSize = 100;
const pageLimit = 5;
const timestamp = refundEvidenceTimestamp.refine(
  (value) => !/\.\d{7}/.test(value),
);
const input = z
  .object({
    authorizationId: refundEvidenceId,
    merchantId: refundEvidenceId,
    transactionId: refundEvidenceId,
    reference: refundEvidenceReference,
    amount: refundEvidenceAmount,
    authorizedAt: timestamp,
  })
  .refine((value) => value.reference === `DF-${value.authorizationId}`);

export function palplussRefundHasExplicitNullReceipt(value: {
  mpesaReceipt?: unknown;
  mpesa_receipt?: unknown;
}) {
  return (
    (value.mpesaReceipt === null || value.mpesa_receipt === null) &&
    value.mpesaReceipt == null &&
    value.mpesa_receipt == null
  );
}

const transaction = z
  .object({
    transactionId: refundEvidenceId.nullish(),
    transaction_id: refundEvidenceId.nullish(),
    tenantId: refundEvidenceId.nullish(),
    tenant_id: refundEvidenceId.nullish(),
    reference: refundEvidenceReference.nullish(),
    accountReference: refundEvidenceReference.nullish(),
    external_reference: refundEvidenceReference.nullish(),
    phone: refundEvidencePhone.nullish(),
    phone_number: refundEvidencePhone.nullish(),
    createdAt: timestamp.nullish(),
    created_at: timestamp.nullish(),
    updatedAt: timestamp.nullish(),
    updated_at: timestamp.nullish(),
    type: z.literal("B2C"),
    status: z.literal("REVERSED"),
    amount: refundEvidenceAmount,
    currency: z.literal("KES"),
    mpesaReceipt: z.unknown().optional(),
    mpesa_receipt: z.unknown().optional(),
    livemode: z.literal(true).optional(),
  })
  .refine(palplussRefundHasExplicitNullReceipt);

const walletEntry = z.object({
  id: refundEvidenceId,
  transactionId: refundEvidenceId.nullable(),
  wallet: z.string().max(15),
  direction: z.string().max(10),
  entryType: z.string().max(100),
  currency: z.string().max(3),
  amount: z.number().finite(),
  createdAt: timestamp,
  tenantId: refundEvidenceId.nullish(),
  tenant_id: refundEvidenceId.nullish(),
  livemode: z.literal(true).optional(),
});
const history = z.object({
  items: z.array(walletEntry).max(pageSize),
  nextCursor: z.string().min(1).max(512).nullable(),
  livemode: z.literal(true).optional(),
});

export type PalplussDepositRefundReturn = {
  merchantId: string;
  authorizationId: string;
  transactionId: string;
  reference: string;
  amount: number;
  currency: "KES";
  phone: string;
  debitId: string;
  debitAt: string;
  creditId: string;
  creditAt: string;
  reversedAt: string;
  createdAt: string;
};

type Reader = NonNullable<
  Awaited<ReturnType<typeof openPalplussDepositRefundRead>>
>;

async function readWalletLeg(
  reader: Reader,
  wanted: z.infer<typeof input>,
  category: "payout" | "refund",
) {
  const filters = new URLSearchParams({
    wallet: "b2c",
    category,
    limit: String(pageSize),
  });
  const visited = new Set<string>();
  let match: z.infer<typeof walletEntry> | null = null;

  for (let page = 0; page < pageLimit; page++) {
    const result = history.safeParse(
      await reader.get(`/wallets/history?${filters}`),
    );
    if (!result.success) return null;
    for (const row of result.data.items) {
      if (row.transactionId !== wanted.transactionId) continue;
      const allowedLeg =
        category === "payout"
          ? row.entryType === "B2C_WITHDRAWAL" && row.direction === "DEBIT"
          : (row.entryType === "B2C_REVERSAL" ||
              row.entryType === "B2C_WITHDRAWAL_REVERSAL") &&
            row.direction === "CREDIT";
      const merchant = palplussRefundField(row.tenantId, row.tenant_id);
      if (
        match ||
        !allowedLeg ||
        row.wallet !== "b2c" ||
        row.currency !== "KES" ||
        row.amount !== wanted.amount ||
        ((row.tenantId || row.tenant_id) && merchant !== wanted.merchantId)
      )
        return null;
      match = row;
    }

    const next = result.data.nextCursor;
    if (next === null) return match;
    if (visited.has(next)) return null;
    visited.add(next);
    filters.set("cursor", next);
  }
  return null;
}

function microseconds(value: string) {
  const fraction = /\.(\d+)/.exec(value)?.[1] ?? "";
  return Date.parse(value) * 1000 + Number(fraction.padEnd(6, "0").slice(3));
}

export async function verifyPalplussDepositRefundReturn({
  apiKey,
  fetcher = fetch,
  ...options
}: z.input<typeof input> & {
  apiKey: string;
  fetcher?: typeof fetch;
}): Promise<PalplussDepositRefundReturn | null> {
  const parsed = input.safeParse(options);
  if (!parsed.success) return null;
  const wanted = parsed.data;
  const reader = await openPalplussDepositRefundRead(apiKey, fetcher);
  if (!reader) return null;

  const verified = transaction.safeParse(
    await reader.get(`/transactions/${wanted.transactionId}`),
  );
  if (!verified.success) return null;
  const row = verified.data;
  const phone = palplussRefundField(row.phone, row.phone_number);
  const createdAt = palplussRefundField(row.createdAt, row.created_at);
  const reversedAt = palplussRefundField(row.updatedAt, row.updated_at);
  if (
    palplussRefundField(row.transactionId, row.transaction_id) !==
      wanted.transactionId ||
    palplussRefundField(row.tenantId, row.tenant_id) !== wanted.merchantId ||
    palplussRefundField(
      row.reference,
      row.accountReference,
      row.external_reference,
    ) !== wanted.reference ||
    row.amount !== wanted.amount ||
    !phone ||
    !createdAt ||
    !reversedAt ||
    microseconds(createdAt) < microseconds(wanted.authorizedAt) ||
    microseconds(reversedAt) < microseconds(createdAt)
  )
    return null;

  const [debit, credit] = await Promise.all([
    readWalletLeg(reader, wanted, "payout"),
    readWalletLeg(reader, wanted, "refund"),
  ]);
  if (
    !debit ||
    !credit ||
    debit.id === credit.id ||
    microseconds(debit.createdAt) < microseconds(createdAt) ||
    microseconds(credit.createdAt) < microseconds(debit.createdAt) ||
    !(await reader.stillReadOnly())
  )
    return null;

  return {
    merchantId: wanted.merchantId,
    authorizationId: wanted.authorizationId,
    transactionId: wanted.transactionId,
    reference: wanted.reference,
    amount: row.amount,
    currency: row.currency,
    phone,
    debitId: debit.id,
    debitAt: debit.createdAt,
    creditId: credit.id,
    creditAt: credit.createdAt,
    reversedAt,
    createdAt,
  };
}
