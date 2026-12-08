import { readDepositRefundPayment } from "@/lib/landlord/lease-deposit-refund-payment";
import { depositRefundId } from "@/lib/landlord/lease-deposit-refunds";
import {
  collectionReceiptDocument,
  collectionReceiptHeaders,
} from "@/lib/payments/collection-receipt";
import { createClient } from "@/lib/supabase/server";
import { getCachedRoles } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";

export const dynamic = "force-dynamic";

function failure(status: 401 | 404 | 503) {
  const message =
    status === 401
      ? "Sign in to view this receipt."
      : status === 404
        ? "Refund receipt unavailable."
        : "Couldn’t load the refund receipt. Try again.";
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
  const statement = depositRefundId.safeParse((await params).statementId);
  if (!statement.success) return failure(404);
  try {
    const {
      data: { user },
      error,
    } = await (await createClient()).auth.getUser();
    if (!user || error) return failure(401);
    const scope = { actor: user.id, statementId: statement.data };
    let result = await readDepositRefundPayment({ ...scope, side: "tenant" });
    if (result.state === "missing") {
      const roles = await getCachedRoles();
      if (roles.error) return failure(503);
      if (hasRole(roles.roles, "landlord"))
        result = await readDepositRefundPayment({ ...scope, side: "landlord" });
    }
    if (result.state === "unavailable") return failure(503);
    if (
      result.state !== "ready" ||
      !result.data.receipt ||
      !result.data.paid_on
    )
      return failure(404);
    const { data } = result;
    const download = new URL(request.url).searchParams.get("download") === "1";
    return new Response(
      collectionReceiptDocument({
        title: "Security deposit refund receipt",
        amount: data.amount,
        paidOn: data.paid_on!,
        receipt: data.receipt!,
        details: [
          ["Unit", data.unit_label],
          ["Refund reference", data.reference],
        ],
        notice:
          data.status === "review"
            ? "Historical receipt. A later payment update requires review."
            : undefined,
        download,
      }),
      {
        headers: {
          ...collectionReceiptHeaders,
          "Content-Type": "text/html; charset=utf-8",
          ...(download && {
            "Content-Disposition": `attachment; filename="mitasafi-deposit-refund-${statement.data.slice(0, 8)}.html"`,
          }),
        },
      },
    );
  } catch {
    return failure(503);
  }
}
