import { z } from "zod";
import { sameMeasurementOrigin } from "@/lib/analytics/signal-request";
import {
  getPalplussCollectionConfig,
  normalizePalplussPhone,
  readPalplussWireBody,
} from "@/lib/payments/palpluss";
import {
  readRentCheckout,
  startRentCheckout,
} from "@/lib/payments/palpluss-rent";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const uuid = z.string().uuid();
const rentPeriod = z.string().regex(/^[2-9]\d{3}-(0[1-9]|1[0-2])$/);
const validCents = (amount: number) => amount === Number(amount.toFixed(2));
const input = z
  .object({
    leaseId: uuid,
    period: rentPeriod,
    amount: z.number().finite().min(1).max(10_000_000).refine(validCents),
    billId: uuid.optional(),
    planId: uuid.optional(),
    expectedBalance: z
      .number()
      .finite()
      .min(1)
      .max(9_999_999_999.99)
      .refine(validCents)
      .optional(),
    phoneNumber: z.string().min(9).max(24),
  })
  .strict()
  .refine(
    ({ billId, expectedBalance, planId }) =>
      Boolean(billId) === (expectedBalance !== undefined) &&
      (!planId || Boolean(billId)),
  );

function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function fail(error: string, status: number) {
  return json({ success: false, error }, status);
}

async function actor() {
  const { data, error } = await (await createClient()).auth.getUser();
  return error ? null : data.user?.id;
}

export async function GET(request: Request) {
  try {
    const params = new URL(request.url).searchParams;
    const lease = uuid.safeParse(params.get("leaseId"));
    if (!lease.success)
      return fail("Choose a lease to view your rent payment.", 400);
    const selected = rentPeriod
      .optional()
      .safeParse(params.get("period") ?? undefined);
    if (!selected.success || params.getAll("period").length > 1)
      return fail("Choose a valid rent month.", 400);
    const userId = await actor();
    if (!userId) return fail("Sign in to view your rent payment.", 401);
    const result = await readRentCheckout(
      userId,
      lease.data,
      getPalplussCollectionConfig(),
      selected.data,
    );
    return result
      ? json(result)
      : fail("Could not load your rent payment. Try again.", 503);
  } catch {
    return fail("Could not load your rent payment. Try again.", 503);
  }
}

export async function POST(request: Request) {
  if (!sameMeasurementOrigin(request))
    return fail("Open Rent from your dashboard to pay.", 403);
  try {
    const bytes = await readPalplussWireBody(request.body, 768);
    let data: unknown;
    try {
      data = bytes && JSON.parse(bytes.toString("utf8"));
    } catch {
      data = null;
    }
    const parsed = input.safeParse(data);
    if (!parsed.success)
      return fail("Check the lease, rent amount and M-Pesa number.", 400);
    const phone = normalizePalplussPhone(parsed.data.phoneNumber);
    if (!phone) return fail("Enter a valid Kenyan M-Pesa number.", 400);
    const userId = await actor();
    if (!userId) return fail("Sign in to pay rent.", 401);
    const config = getPalplussCollectionConfig();
    if (!config)
      return fail("Online rent payments are temporarily unavailable.", 503);
    const { leaseId, amount, period, billId, expectedBalance, planId } =
      parsed.data;
    const [year, month] = period.split("-").map(Number);
    const result = await startRentCheckout(
      userId,
      leaseId,
      year,
      month,
      amount,
      phone,
      config,
      billId && expectedBalance !== undefined
        ? { billId, expectedBalance, ...(planId && { planId }) }
        : undefined,
    );
    if (!result)
      return fail(
        "Could not confirm the payment request. Check the payment status before trying again.",
        503,
      );
    if (result === "price_changed")
      return fail(
        "Your rent balance changed. Refresh the amount before paying.",
        409,
      );
    if (result === "plan_changed")
      return fail("Your payment plan changed. Refresh before paying.", 409);
    if (result === "partial_not_allowed")
      return fail(
        "This bill must be paid in full. Refresh the amount before paying.",
        409,
      );
    if (result === "unsupported_amount")
      return fail(
        "That amount is outside the M-Pesa limits for this bill. Refresh and choose another amount.",
        409,
      );
    if (typeof result === "string")
      return fail("Online payment is unavailable for this rent balance.", 409);
    return json(result);
  } catch {
    return fail(
      "Could not confirm the payment request. Check the payment status before trying again.",
      503,
    );
  }
}
