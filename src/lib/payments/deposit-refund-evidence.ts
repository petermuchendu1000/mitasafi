import { createHmac } from "node:crypto";
import { z } from "zod";
import { isPalplussTestReceipt } from "./palpluss-wire";

export const depositRefundEvidencePath =
  "/api/payments/deposits/refund-evidence";
export const depositRefundEvidenceMaxBytes = 4096;

export function decodeDepositRefundEvidenceSecret(encoded: string) {
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded)) return null;
  const key = Buffer.from(encoded, "base64");
  return key.length === 32 && key.toString("base64") === encoded ? key : null;
}

export function depositRefundEvidenceSignature(
  key: Uint8Array,
  timestamp: string,
  raw: Uint8Array,
) {
  return createHmac("sha256", key)
    .update(`v1.${timestamp}.`)
    .update(raw)
    .digest();
}

export const refundEvidenceId = z
  .string()
  .uuid()
  .refine(
    (value) =>
      value === value.toLowerCase() &&
      value !== "00000000-0000-0000-0000-000000000000",
  );
export const refundEvidenceReference = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,119}$/)
  .refine((value) => !/^(pp_(live|test)_|whsec_)/i.test(value));
export const refundEvidenceAmount = z
  .number()
  .finite()
  .min(10)
  .max(99_999_999.99)
  .refine((value) => value === Number(value.toFixed(2)));
export const refundEvidenceTimestamp = z
  .string()
  .max(32)
  .datetime({ offset: true })
  .refine((value) => {
    const date = Date.parse(value);
    return (
      Number.isFinite(date) &&
      date >= Date.UTC(2000, 0, 1) &&
      date <= Date.now()
    );
  });
export const refundEvidencePhone = z
  .string()
  .regex(/^\+?254[17][0-9]{8}$/)
  .transform((value) => value.replace(/^\+/, ""));
export const refundEvidenceReceipt = z
  .string()
  .regex(/^(?=.*[A-Za-z])[A-Za-z0-9]{10}$/)
  .transform((value) => value.toUpperCase())
  .refine((value) => !isPalplussTestReceipt(value));

export const depositRefundEvidence = z
  .object({
    authorizationId: refundEvidenceId,
    eventId: refundEvidenceReference,
    transaction: z
      .object({
        id: refundEvidenceId,
        merchantId: refundEvidenceId,
        type: z.literal("B2C"),
        status: z.enum(["SUCCESS", "REVERSED"]),
        reference: refundEvidenceReference,
        amount: refundEvidenceAmount,
        currency: z.literal("KES"),
        phone: refundEvidencePhone,
        receipt: refundEvidenceReceipt,
        occurredAt: refundEvidenceTimestamp,
        livemode: z.literal(true),
      })
      .strict(),
    wallet: z
      .object({
        id: refundEvidenceReference,
        transactionId: refundEvidenceId,
        merchantId: refundEvidenceId,
        wallet: z.literal("b2c"),
        entryType: z.enum(["B2C_WITHDRAWAL", "B2C_REVERSAL"]),
        direction: z.enum(["DEBIT", "CREDIT"]),
        amount: refundEvidenceAmount,
        currency: z.literal("KES"),
        occurredAt: refundEvidenceTimestamp,
        livemode: z.literal(true),
      })
      .strict(),
  })
  .strict()
  .refine(
    ({ authorizationId, transaction, wallet }) =>
      transaction.reference === `DF-${authorizationId}` &&
      wallet.transactionId === transaction.id &&
      wallet.merchantId === transaction.merchantId &&
      wallet.amount === transaction.amount &&
      (transaction.status === "SUCCESS"
        ? wallet.direction === "DEBIT" && wallet.entryType === "B2C_WITHDRAWAL"
        : wallet.direction === "CREDIT" && wallet.entryType === "B2C_REVERSAL"),
  );

export type DepositRefundEvidence = z.infer<typeof depositRefundEvidence>;
