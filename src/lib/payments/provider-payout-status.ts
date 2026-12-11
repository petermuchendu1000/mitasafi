import { z } from "zod";
import { payoutPhone } from "./payout";

export const providerPayoutDispatchState = z.enum([
  "queued", "sending", "pending_approval", "submitted", "review",
  "paid", "returned", "blocked", "cancelled",
]);
export type ProviderPayoutDispatchState = z.infer<typeof providerPayoutDispatchState>;

const lastFour = z.string().regex(/^\d{4}$/);
export const providerPayoutDispatchReference = /^PW-([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i;

export const adminPayoutDispatchSchema = z.object({
  state: providerPayoutDispatchState.nullable(),
  reference: z.string().regex(providerPayoutDispatchReference).nullable(),
  approval_id: z.string().uuid().nullable().optional(),
  last_four: lastFour.nullable(),
  updated_at: z.string().datetime({ offset: true }),
  can_queue: z.boolean(),
  can_cancel: z.boolean(),
  can_recheck: z.boolean(),
});

export const providerPayoutDispatchesSchema = z.array(z.object({
  payout_id: z.string().uuid(),
  state: providerPayoutDispatchState,
  last_four: lastFour.nullable(),
}));

export const adminDispatchCopy: Record<ProviderPayoutDispatchState, { label: string; next: string }> = {
  queued: { label: "Queued", next: "The wallet amount stays reserved until the payout is confirmed or returned." },
  sending: { label: "Checking with PalPluss", next: "Wait for the PalPluss response. Use this payout’s reference to check on it." },
  pending_approval: { label: "Awaiting PalPluss approval", next: "In the PalPluss console, find this reference and verify the amount and destination before approving." },
  submitted: { label: "Transfer in progress", next: "MitaSafi checks PalPluss for the final outcome." },
  review: { label: "Needs review", next: "Check the reference in PalPluss. Keep the wallet amount reserved while MitaSafi verifies the outcome." },
  paid: { label: "Paid", next: "PalPluss confirmed the M-Pesa transfer." },
  returned: { label: "Returned to wallet", next: "MitaSafi confirmed the outcome and restored the wallet balance." },
  blocked: { label: "Stopped during transfer checks", next: "The amount stays reserved. Check PalPluss and the wallet entries before recording an outcome." },
  cancelled: { label: "Cancelled before sending", next: "The amount stays reserved. Use the existing review actions to resolve this request." },
};

export const providerDispatchCopy: Record<ProviderPayoutDispatchState, { label: string; detail?: string }> = {
  queued: { label: "Queued", detail: "We’re getting your payout ready." },
  sending: { label: "In progress", detail: "We’re checking the transfer with our payment partner." },
  pending_approval: { label: "Awaiting approval", detail: "We’ll update this when the transfer moves forward." },
  submitted: { label: "In progress", detail: "We’re waiting for M-Pesa to confirm the transfer." },
  review: { label: "Under review", detail: "We’re checking what happened. The amount is still reserved." },
  paid: { label: "Paid to M-Pesa" },
  returned: { label: "Returned to wallet" },
  blocked: { label: "Under review", detail: "The amount is still reserved while we review your request." },
  cancelled: { label: "Under review", detail: "The amount is still reserved while we review your request." },
};

export function payoutRequestReference(value: string | null) {
  const reference = value?.trim().toUpperCase();
  return reference && /^PO-[A-F0-9]{12}$/.test(reference) && !payoutPhone(reference.slice(3)) ? reference : null;
}

export function payoutMpesaReceipt(value: string | null) {
  const receipt = value?.trim().toUpperCase();
  return receipt && /^[A-Z0-9]{10}$/.test(receipt) && /[A-Z]/.test(receipt) && !/\d{9}/.test(receipt)
    ? receipt
    : null;
}
