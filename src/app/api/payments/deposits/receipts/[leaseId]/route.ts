import { z } from "zod";
import {
  collectionReceiptDocument,
  collectionReceiptHeaders,
} from "@/lib/payments/collection-receipt";
import {
  collectionPaymentAmount,
  collectionReceiptCode,
} from "@/lib/payments/palpluss-full-charge";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const uuid = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const receipt = z.object({
  lease_id: uuid,
  unit_label: z.string().max(200).nullable(),
  amount: collectionPaymentAmount,
  currency: z.literal("KES"),
  paid_on: z.string().date(),
  receipt: collectionReceiptCode,
});

function html(value: z.infer<typeof receipt>, download: boolean) {
  const details: [string, string][] = [];
  if (value.unit_label) details.push(["Unit", value.unit_label]);
  details.push(["Lease reference", value.lease_id.slice(0, 8).toUpperCase()]);
  return collectionReceiptDocument({
    title: "Security deposit receipt",
    amount: value.amount,
    paidOn: value.paid_on,
    receipt: value.receipt,
    details,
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
  { params }: { params: Promise<{ leaseId: string }> },
) {
  const lease = uuid.safeParse((await params).leaseId);
  if (!lease.success) return missing();
  try {
    const { data: session, error: authError } = await (
      await createClient()
    ).auth.getUser();
    if (authError || !session.user)
      return error("Sign in to view this receipt.", 401);
    const result = await createAdminClient()
      .rpc("get_lease_deposit_receipt", {
        p_actor_id: session.user.id,
        p_lease_id: lease.data,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (result.error) return unavailable();
    if (result.data === null) return missing();
    const saved = receipt.safeParse(result.data);
    if (!saved.success || saved.data.lease_id !== lease.data)
      return unavailable();

    const download = new URL(request.url).searchParams.get("download") === "1";
    return new Response(html(saved.data, download), {
      headers: {
        ...collectionReceiptHeaders,
        "Content-Type": "text/html; charset=utf-8",
        ...(download && {
          "Content-Disposition": `attachment; filename="mitasafi-deposit-receipt-${lease.data.slice(0, 8)}.html"`,
        }),
      },
    });
  } catch {
    return unavailable();
  }
}
