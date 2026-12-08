import { z } from "zod";
import {
  isMeasurementJson,
  readMeasurementPayload,
  sameMeasurementOrigin,
} from "@/lib/analytics/signal-request";
import {
  getPalplussCollectionConfig,
  normalizePalplussPhone,
} from "@/lib/payments/palpluss";
import {
  readUtilityCheckout,
  startUtilityCheckout,
  utilityPaymentAmount,
} from "@/lib/payments/palpluss-utilities";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const input = z
  .object({
    invoiceId: uuid,
    amount: utilityPaymentAmount,
    phoneNumber: z.string().min(9).max(24),
  })
  .strict();

function json(value: unknown, status = 200) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

function fail(message: string, status: number) {
  return json({ success: false, error: message }, status);
}

async function actor() {
  const { data, error } = await (await createClient()).auth.getUser();
  return error ? null : data.user?.id;
}

const incomplete = () =>
  fail(
    "Couldn’t confirm the payment request. Check the payment status before trying again.",
    503,
  );
const unavailable = () =>
  fail("Couldn’t load the utility payment. Try again.", 503);
const missing = () => fail("Utility invoice unavailable.", 404);

export async function GET(request: Request) {
  const ids = new URL(request.url).searchParams.getAll("invoiceId");
  const invoice = uuid.safeParse(ids[0]);
  if (!invoice.success || ids.length !== 1)
    return fail("Choose a utility invoice.", 400);

  try {
    const actorId = await actor();
    if (!actorId) return fail("Sign in to view your utility payment.", 401);
    const current = await readUtilityCheckout(
      actorId,
      invoice.data,
      getPalplussCollectionConfig(),
    );
    if (current === "not_found") return missing();
    return current ? json(current) : unavailable();
  } catch {
    return unavailable();
  }
}

export async function POST(request: Request) {
  if (!sameMeasurementOrigin(request))
    return fail("Open Utilities from your dashboard to pay.", 403);
  if (!isMeasurementJson(request.headers))
    return fail("Send a utility payment request as JSON.", 415);

  try {
    const payload = input.safeParse(
      await readMeasurementPayload(request.body, 768),
    );
    if (!payload.success)
      return fail("Check the invoice, amount and M-Pesa number.", 400);
    const phone = normalizePalplussPhone(payload.data.phoneNumber);
    if (!phone) return fail("Enter a valid Kenyan M-Pesa number.", 400);

    const actorId = await actor();
    if (!actorId) return fail("Sign in to pay for utilities.", 401);
    const config = getPalplussCollectionConfig();
    if (!config)
      return fail("Online utility payments are temporarily unavailable.", 503);
    const current = await startUtilityCheckout(
      actorId,
      payload.data.invoiceId,
      payload.data.amount,
      phone,
      config,
    );
    if (!current) return incomplete();
    if (current === "not_found") return missing();
    if (current === "price_changed")
      return fail(
        "This invoice amount changed. Refresh it before paying.",
        409,
      );
    if (current === "unavailable")
      return fail(
        "Online payment is unavailable for this utility invoice.",
        409,
      );
    return json(current);
  } catch {
    return incomplete();
  }
}
