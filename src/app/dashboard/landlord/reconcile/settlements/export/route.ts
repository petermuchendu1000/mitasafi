import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { toCsv } from "@/lib/landlord/reports";
import { rentSettlementMonth } from "@/lib/landlord/rent-settlements";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const civilDate = z.string().date();
const rows = z
  .array(
    z.object({
      record_id: z.string().uuid(),
      record_type: z.enum(["payment", "statement_entry"]),
      activity_on: civilDate,
      paid_on: civilDate.nullable(),
      rent_month: z
        .string()
        .regex(/^\d{4}-(0[1-9]|1[0-2])$/)
        .nullable(),
      receipt: z
        .string()
        .regex(/^[A-Z0-9]{10}$/)
        .nullable(),
      amount: z.number().finite().positive(),
      currency: z.literal("KES"),
      source_kind: z.enum(["bank", "paybill"]).nullable(),
      bank_posted_on: civilDate.nullable(),
      paybill_posted_on: civilDate.nullable(),
      status: z.string().regex(/^[a-z_]{1,80}$/),
      included_in_snapshot: z.boolean().nullish(),
    }),
  )
  .max(20000);
const payload = z.union([
  z.object({ month: civilDate, rows }),
  z.object({ too_large: z.literal(true) }),
]);

const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};

function error(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { ...privateHeaders, "Content-Type": "text/plain; charset=utf-8" },
  });
}

export async function GET(request: Request) {
  const query = new URL(request.url).searchParams;
  const month = rentSettlementMonth(query.get("month"));
  if (!month || query.getAll("month").length !== 1)
    return error("Choose a valid settlement month.", 400);

  try {
    const [{ user, error: authError }, { roles, error: roleError }] =
      await Promise.all([getCachedUser(), getCachedRoles()]);
    if (authError || !user) return error("Sign in to export settlements.", 401);
    if (roleError || !hasRole(roles, "landlord"))
      return error("Landlord access is required.", 403);

    const requestedMonth = `${month}-01`;
    const result = await createAdminClient()
      .rpc("export_landlord_rent_settlements", {
        p_actor_id: user.id,
        p_month: requestedMonth,
      })
      .abortSignal(AbortSignal.timeout(20_000));
    const parsed = payload.safeParse(result.data);
    if (result.error || !parsed.success)
      return error("Couldn’t prepare the settlement export.", 503);
    if ("too_large" in parsed.data)
      return error("This month exceeds the online export limit.", 413);
    if (parsed.data.month !== requestedMonth)
      return error("Couldn’t prepare the settlement export.", 503);

    const csv = toCsv(
      [
        "Record type",
        "Record ID",
        "Activity date",
        "Payment date",
        "Rent month",
        "Verified M-Pesa receipt",
        "Amount",
        "Currency",
        "Statement source",
        "Bank posted date",
        "Paybill posted date",
        "Status",
        "Included in month snapshot",
      ],
      parsed.data.rows.map((row) => [
        row.record_type,
        row.record_id,
        row.activity_on,
        row.paid_on,
        row.rent_month,
        row.receipt,
        row.amount,
        row.currency,
        row.source_kind,
        row.bank_posted_on,
        row.paybill_posted_on,
        row.status,
        row.included_in_snapshot == null
          ? null
          : row.included_in_snapshot
            ? "Yes"
            : "No",
      ]),
    );

    return new Response(csv, {
      headers: {
        ...privateHeaders,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="mitasafi-rent-settlements-${month}.csv"`,
      },
    });
  } catch {
    return error("Couldn’t prepare the settlement export.", 503);
  }
}
