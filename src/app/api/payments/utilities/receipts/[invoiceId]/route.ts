import { z } from "zod";
import {
  collectionReceiptDocument,
  collectionReceiptHeaders,
} from "@/lib/payments/collection-receipt";
import {
  utilityPaymentAmount,
  utilityReceiptCode,
} from "@/lib/payments/palpluss-utilities";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const utility = {
  water: "Water",
  electricity: "Electricity",
  garbage: "Garbage",
  internet: "Internet",
} as const;
const receipt = z.object({
  invoice_id: uuid,
  lease_id: uuid,
  unit_label: z.string().max(200).nullable(),
  category: z.enum(["water", "electricity", "garbage", "internet"]),
  period: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  amount: utilityPaymentAmount,
  currency: z.literal("KES"),
  paid_on: z.string().date(),
  receipt: utilityReceiptCode,
});

const monthFormat = new Intl.DateTimeFormat("en-KE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function html(value: z.infer<typeof receipt>, download: boolean) {
  const period = monthFormat.format(new Date(`${value.period}-01T00:00:00Z`));
  return collectionReceiptDocument({
    title: "Utility payment receipt",
    amount: value.amount,
    paidOn: value.paid_on,
    receipt: value.receipt,
    details: [
      ["Utility", utility[value.category]],
      ["Billing month", period],
      ...(value.unit_label
        ? [["Unit", value.unit_label] as [string, string]]
        : []),
    ],
    download,
  });
}

function error(message: string, status: number) {
  return new Response(message, {
    status,
    headers: {
      ...collectionReceiptHeaders,
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

const missing = () => error("Receipt unavailable.", 404);
const unavailable = () => error("Couldn’t load the receipt. Try again.", 503);

export async function GET(
  request: Request,
  { params }: { params: Promise<{ invoiceId: string }> },
) {
  const invoice = uuid.safeParse((await params).invoiceId);
  if (!invoice.success) return missing();
  try {
    const { data: session, error: authError } = await (
      await createClient()
    ).auth.getUser();
    if (authError || !session.user)
      return error("Sign in to view this receipt.", 401);
    const result = await createAdminClient()
      .rpc("get_utility_receipt", {
        p_actor_id: session.user.id,
        p_invoice_id: invoice.data,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (result.error) return unavailable();
    if (result.data === null) return missing();
    const saved = receipt.safeParse(result.data);
    if (!saved.success || saved.data.invoice_id !== invoice.data)
      return unavailable();

    const download = new URL(request.url).searchParams.get("download") === "1";
    return new Response(html(saved.data, download), {
      headers: {
        ...collectionReceiptHeaders,
        "Content-Type": "text/html; charset=utf-8",
        ...(download && {
          "Content-Disposition": `attachment; filename="mitasafi-utility-receipt-${invoice.data.slice(0, 8)}.html"`,
        }),
      },
    });
  } catch {
    return unavailable();
  }
}
