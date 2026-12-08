import { z } from "zod";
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

const privacy = {
  "Cache-Control": "private, no-store, max-age=0",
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
const dateFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "long",
  timeZone: "UTC",
});
const monthFormat = new Intl.DateTimeFormat("en-KE", {
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function html(value: z.infer<typeof receipt>, download: boolean) {
  const period = monthFormat.format(new Date(`${value.period}-01T00:00:00Z`));
  const date = dateFormat.format(new Date(`${value.paid_on}T00:00:00Z`));
  const amount = `${value.currency} ${amountFormat.format(value.amount)}`;
  return `<!doctype html>
<html lang="en-KE">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Utility payment receipt | MitaSafi</title>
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
    a { display: inline-flex; align-items: center; min-height: 44px; margin-top: 12px; color: #0f766e; font-weight: 650; text-underline-offset: 3px; }
    a:focus-visible { outline: 2px solid #0f766e; outline-offset: 3px; }
    @media print { body { padding: 0; } main { margin: 0 auto; } a { display: none; } }
  </style>
</head>
<body>
  <main>
    <header>
      <p class="wordmark">MitaSafi</p>
      <h1>Utility payment receipt</h1>
      <p class="amount">${amount}</p>
    </header>
    <dl>
      <div><dt>Utility</dt><dd>${utility[value.category]}</dd></div>
      <div><dt>Billing month</dt><dd>${period}</dd></div>
      ${value.unit_label ? `<div><dt>Unit</dt><dd>${escapeHtml(value.unit_label)}</dd></div>` : ""}
      <div><dt>Paid on</dt><dd><time datetime="${value.paid_on}">${date}</time></dd></div>
      <div><dt>Payment method</dt><dd>M-Pesa via Palpluss</dd></div>
      <div><dt>M-Pesa receipt</dt><dd>${value.receipt}</dd></div>
    </dl>
    ${download ? "" : '<a href="?download=1" download>Download receipt</a>'}
  </main>
</body>
</html>`;
}

function error(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { ...privacy, "Content-Type": "text/plain; charset=utf-8" },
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
        ...privacy,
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
