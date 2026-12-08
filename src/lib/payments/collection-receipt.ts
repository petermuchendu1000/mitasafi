import "server-only";

export const collectionReceiptHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
};
const formatAmount = new Intl.NumberFormat("en-KE", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const formatDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "long",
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

export function collectionReceiptDocument({
  title,
  amount,
  paidOn,
  receipt,
  details,
  download,
  notice,
}: {
  title: string;
  amount: number;
  paidOn: string;
  receipt: string;
  details: Array<[label: string, value: string]>;
  download: boolean;
  notice?: string;
}) {
  const paid = formatDate.format(new Date(`${paidOn}T00:00:00Z`));
  return `<!doctype html>
<html lang="en-KE">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)} | MitaSafi</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 24px; color: #172322; background: #fff; font: 16px/1.5 system-ui, sans-serif; }
    main { max-width: 520px; margin: clamp(16px, 7vw, 72px) auto; }
    header { padding-bottom: 20px; border-bottom: 1px solid #d9e1df; }
    h1 { margin: 6px 0 2px; font-size: clamp(1.55rem, 6vw, 2rem); line-height: 1.22; letter-spacing: -0.025em; }
    p { margin: 0; }
    .wordmark { color: #0f766e; font-weight: 700; }
    .amount { margin-top: 12px; font-size: 1.5rem; font-weight: 700; font-variant-numeric: tabular-nums; }
    .notice { margin-top: 12px; color: #704321; }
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
      <h1>${escapeHtml(title)}</h1>
      <p class="amount">KES ${formatAmount.format(amount)}</p>
      ${notice ? `<p class="notice">${escapeHtml(notice)}</p>` : ""}
    </header>
    <dl>
      ${details.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("\n")}
      <div><dt>Paid on</dt><dd><time datetime="${escapeHtml(paidOn)}">${escapeHtml(paid)}</time></dd></div>
      <div><dt>Payment method</dt><dd>M-Pesa via Palpluss</dd></div>
      <div><dt>M-Pesa receipt</dt><dd>${escapeHtml(receipt)}</dd></div>
    </dl>
    ${download ? "" : '<a href="?download=1" download>Download receipt</a>'}
  </main>
</body>
</html>`;
}
