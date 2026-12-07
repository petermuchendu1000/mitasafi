import { z } from "zod";
import { rentIssuePath } from "@/lib/payments/rent-reversals";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

const uuid = z.string().uuid();
const receiptSchema = z.object({
  attempt_id: uuid,
  period_year: z.number().int().min(2000).max(9999),
  period_month: z.number().int().min(1).max(12),
  amount: z.number().finite().min(1).max(10_000_000),
  currency: z.literal("KES"),
  receipt: z.string().regex(/^(?=.*[A-Z])[A-Z0-9]{10}$/),
  paid_on: z.string().date(),
});

const privacyHeaders = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};

const amountFormat = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const monthFormat = new Intl.DateTimeFormat("en-KE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const dateFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "long",
  timeZone: "UTC",
});

function receiptDocument(
  receipt: z.infer<typeof receiptSchema>,
  download: boolean,
) {
  const month = monthFormat.format(
    new Date(Date.UTC(receipt.period_year, receipt.period_month - 1)),
  );
  const paid = dateFormat.format(new Date(`${receipt.paid_on}T00:00:00Z`));
  const amount = `${receipt.currency} ${amountFormat.format(receipt.amount)}`;
  return `<!doctype html>
<html lang="en-KE">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Rent payment receipt | MitaSafi</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; color: #172322; background: #fff; font: 16px/1.5 system-ui, sans-serif; }
    main { max-width: 520px; margin: clamp(16px, 7vw, 72px) auto; }
    header { padding-bottom: 20px; border-bottom: 1px solid #d9e1df; }
    h1 { margin: 6px 0 2px; font-size: clamp(1.55rem, 6vw, 2rem); line-height: 1.22; letter-spacing: -0.025em; }
    p { margin: 0; }
    .wordmark { color: #0f766e; font-weight: 700; }
    .amount { margin-top: 12px; font-size: 1.5rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    dl { margin: 0; }
    dl div { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; padding-block: 13px; border-bottom: 1px solid #d9e1df; }
    dt { color: #455653; }
    dd { margin: 0; font-weight: 600; text-align: right; overflow-wrap: anywhere; }
    nav { display: flex; flex-wrap: wrap; gap: 4px 24px; margin-top: 12px; }
    a { display: inline-flex; align-items: center; min-height: 44px; color: #0f766e; font-weight: 650; text-underline-offset: 3px; }
    a:focus-visible { outline: 2px solid #0f766e; outline-offset: 3px; }
    @media print { body { padding: 0; } main { margin: 0 auto; } a { display: none; } }
  </style>
</head>
<body>
  <main>
    <header>
      <p class="wordmark">MitaSafi</p>
      <h1>Rent payment receipt</h1>
      <p class="amount">${amount}</p>
    </header>
    <dl>
      <div><dt>Rent month</dt><dd>${month}</dd></div>
      <div><dt>Paid on</dt><dd><time datetime="${receipt.paid_on}">${paid}</time></dd></div>
      <div><dt>Payment method</dt><dd>M-Pesa via Palpluss</dd></div>
      <div><dt>M-Pesa receipt</dt><dd>${receipt.receipt}</dd></div>
    </dl>
    ${download ? "" : `<nav aria-label="Receipt actions"><a href="?download=1" download>Download receipt</a><a href="${rentIssuePath(receipt.attempt_id)}">Payment issue</a></nav>`}
  </main>
</body>
</html>`;
}

function unavailable(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { ...privacyHeaders, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const id = uuid.safeParse((await params).id);
  if (!id.success) return unavailable("Receipt unavailable.", 404);

  try {
    const { data: session, error: authError } = await (
      await createClient()
    ).auth.getUser();
    if (authError || !session.user)
      return unavailable("Sign in to view this receipt.", 401);

    const { data, error } = await createAdminClient().rpc(
      "get_tenant_rent_payment_receipt",
      {
        p_actor_id: session.user.id,
        p_attempt_id: id.data,
      },
    );
    if (error)
      return unavailable("Could not load the receipt. Try again.", 503);
    if (!data) return unavailable("Receipt unavailable.", 404);
    const receipt = receiptSchema.safeParse(data);
    if (!receipt.success || receipt.data.attempt_id !== id.data.toLowerCase()) {
      return unavailable("Could not load the receipt. Try again.", 503);
    }

    const download = new URL(request.url).searchParams.get("download") === "1";
    return new Response(receiptDocument(receipt.data, download), {
      headers: {
        ...privacyHeaders,
        "Content-Type": "text/html; charset=utf-8",
        ...(download && {
          "Content-Disposition": `attachment; filename="mitasafi-rent-receipt-${receipt.data.receipt}.html"`,
        }),
      },
    });
  } catch {
    return unavailable("Could not load the receipt. Try again.", 503);
  }
}
