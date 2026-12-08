import { formatLeaseDepositAmount } from "@/lib/landlord/lease-deposits";
import { readMoveOutSettlements } from "@/lib/landlord/lease-move-out-report";
import {
  moveOutCategoryLabel,
  moveOutId,
  moveOutStatementPath,
  moveOutStatusLabel,
  type MoveOutStatement,
} from "@/lib/landlord/lease-move-out";
import { createClient } from "@/lib/supabase/server";
import { collectionReceiptHeaders } from "@/lib/payments/collection-receipt";

export const dynamic = "force-dynamic";

const eventDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "long",
  timeZone: "Africa/Nairobi",
});
const dayDate = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "long",
  timeZone: "UTC",
});
const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[char]!,
  );

function document(
  statement: MoveOutStatement,
  unit: string,
  endedOn: string | null,
  download: boolean,
) {
  const money = (amount: number) =>
    escape(formatLeaseDepositAmount(amount, statement.currency));
  const row = (term: string, value: string) =>
    `<div><dt>${escape(term)}</dt><dd>${escape(value)}</dd></div>`;
  const content = statement.items
    .map(
      (item) =>
        `<li><div><strong>${escape(moveOutCategoryLabel[item.category])}</strong><p>${escape(item.description)}</p>${item.evidence_reference ? `<p class="muted">Evidence reference ${escape(item.evidence_reference)}</p>` : ""}</div><strong>${money(item.amount)}</strong></li>`,
    )
    .join("");
  const state = moveOutStatusLabel[statement.status];
  const downloadHref = `${moveOutStatementPath(statement.lease_id, statement.id)}&download=1`;
  return `<!doctype html>
<html lang="en-KE"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Move-out statement | MitaSafi</title><style>
*{box-sizing:border-box}body{margin:0;padding:24px;color:#172322;background:#fff;font:16px/1.5 system-ui,sans-serif}
main{max-width:620px;margin:clamp(16px,7vw,66px) auto;overflow-wrap:anywhere}h1{font-size:clamp(1.55rem,5vw,2rem);line-height:1.2;margin:.25rem 0}h2{font-size:1.08rem;margin:1.15rem 0 .25rem}p,ul,dl{margin:0}
.brand,a{color:#0f766e;font-weight:650}.muted,dt{color:#4b5b57}dl{margin-top:1rem}dl div,li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:12px;padding:.65rem 0;border-bottom:1px solid #d9e1df}dd{margin:0;text-align:right;font-weight:650}ul{padding:0;list-style:none}.note,li p{white-space:pre-wrap}a{display:inline-flex;align-items:center;min-height:44px;margin-top:.5rem}a:focus-visible{outline:2px solid #0f766e;outline-offset:3px}@media print{body{padding:0}main{margin:0 auto}a{display:none}li{break-inside:avoid}}
</style></head><body><main>
<header><p class="brand">MitaSafi</p><h1>Move-out statement</h1><p>${escape(state)} · Version ${statement.version}</p></header>
<dl>${row("Unit", unit)}${endedOn ? row("Lease ended", dayDate.format(new Date(`${endedOn}T00:00:00Z`))) : ""}
${row("Shared on", eventDate.format(new Date(statement.published_at)))}
${statement.decided_at ? row("Responded on", eventDate.format(new Date(statement.decided_at))) : ""}
${row("Deposit held at review", formatLeaseDepositAmount(statement.held, statement.currency))}
${row("Deductions", formatLeaseDepositAmount(statement.deductions, statement.currency))}
${row(statement.status === "agreed" ? "Agreed refund" : "Proposed refund", formatLeaseDepositAmount(statement.return_amount, statement.currency))}</dl>
<section><h2>Deductions</h2>${content ? `<ul>${content}</ul>` : "<p>No deductions.</p>"}</section>
${statement.note ? `<section><h2>Landlord’s note</h2><p class="note">${escape(statement.note)}</p></section>` : ""}
${statement.request_reason ? `<section><h2>Requested changes</h2><p class="note">${escape(statement.request_reason)}</p></section>` : ""}
<section><h2>About this document</h2><p>This copy records the amounts in this statement version. It contains no refund payment record.</p></section>
${download ? "" : `<a href="${escape(downloadHref)}" download>Download statement</a>`}
</main></body></html>`;
}

function unavailable(status: 401 | 404 | 503) {
  const message =
    status === 401
      ? "Sign in to view this statement."
      : status === 404
        ? "Statement unavailable."
        : "Couldn’t load the statement. Try again.";
  return new Response(message, {
    status,
    headers: {
      ...collectionReceiptHeaders,
      "Content-Type": "text/plain; charset=utf-8",
    },
  });
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ statementId: string }> },
) {
  const id = moveOutId.safeParse((await params).statementId);
  const query = new URL(request.url).searchParams;
  const leases = query.getAll("lease");
  const lease = moveOutId.safeParse(leases[0]);
  if (!id.success || !lease.success || leases.length !== 1)
    return unavailable(404);
  try {
    const {
      data: { user },
      error,
    } = await (await createClient()).auth.getUser();
    if (error || !user) return unavailable(401);
    const scope = { actor: user.id, leaseId: lease.data, page: 1 };
    const renter = await readMoveOutSettlements({ ...scope, side: "tenant" });
    const result =
      renter.state === "ready" && renter.data.history.length > 0
        ? renter
        : await readMoveOutSettlements({ ...scope, side: "landlord" });
    if (result.state !== "ready")
      return unavailable(
        result.state === "lease" || renter.state === "lease" ? 404 : 503,
      );
    const row = result.data.rows[0];
    const statement = result.data.history.find(
      (version) => version.id === id.data,
    );
    if (!statement || !row) return unavailable(404);
    const download = query.get("download") === "1";
    return new Response(
      document(
        statement,
        statement.unit_label ?? row.unit_label,
        statement.ended_on ?? row.ended_on,
        download,
      ),
      {
        headers: {
          ...collectionReceiptHeaders,
          "Content-Type": "text/html; charset=utf-8",
          ...(download && {
            "Content-Disposition": `attachment; filename="mitasafi-move-out-${lease.data.slice(0, 8)}-v${statement.version}.html"`,
          }),
        },
      },
    );
  } catch {
    return unavailable(503);
  }
}
