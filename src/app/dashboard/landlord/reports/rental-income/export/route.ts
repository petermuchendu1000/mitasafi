import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import {
  rentalIncomeMonth,
  rentalIncomePropertyKey,
  rentalIncomeReport,
} from "@/lib/landlord/rental-income";
import { toCsv } from "@/lib/landlord/reports";
import { createAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
};
const exportReport = z.union([
  rentalIncomeReport,
  z.object({ too_large: z.literal(true) }),
]);
const revisionId = z
  .string()
  .uuid()
  .transform((value) => value.toLowerCase());
const currencyEvidence = {
  palpluss: "Palpluss receipt",
  bill: "Issued rent bill",
  legacy_unit: "Legacy unit currency",
} as const;

function error(message: string, status: number) {
  return new Response(message, {
    status,
    headers: { ...privateHeaders, "Content-Type": "text/plain; charset=utf-8" },
  });
}

function unavailable() {
  return error("Couldn’t prepare the rent received worksheet.", 503);
}

function exportSelection(query: URLSearchParams) {
  const months = query.getAll("month");
  const properties = query.getAll("property");
  const revisions = query.getAll("revision");

  if (revisions.length) {
    const parsed = revisionId.safeParse(revisions[0]);
    if (
      !parsed.success ||
      revisions.length !== 1 ||
      months.length ||
      properties.length
    )
      return null;
    return { kind: "reviewed", revision: parsed.data } as const;
  }
  const month = rentalIncomeMonth(months[0]);
  const property = rentalIncomePropertyKey.safeParse(properties[0]);
  if (
    !month ||
    months.length !== 1 ||
    properties.length > 1 ||
    (properties.length === 1 && !property.success)
  )
    return null;

  return {
    kind: "live",
    month,
    property: property.success ? property.data : null,
  } as const;
}

function safeWorksheetLabel(value: string) {
  const text = value.replace(/[\t\r\n]/g, " ");
  return /^[=+@-]/.test(text.normalize("NFKC").trimStart()) ? `'${text}` : text;
}

export async function GET(request: Request) {
  const selection = exportSelection(new URL(request.url).searchParams);
  if (!selection)
    return error("Choose a valid month, property or reviewed worksheet.", 400);

  try {
    const [{ user, error: authError }, { roles, error: roleError }] =
      await Promise.all([getCachedUser(), getCachedRoles()]);
    if (authError || !user)
      return error("Sign in to download the worksheet.", 401);
    if (roleError || !hasRole(roles, "landlord"))
      return error("Landlord access is required.", 403);

    const admin = createAdminClient();
    const query =
      selection.kind === "reviewed"
        ? admin.rpc("export_landlord_erits_review", {
            p_actor_id: user.id,
            p_review_id: selection.revision,
          })
        : admin.rpc("export_landlord_erits_collections", {
            p_actor_id: user.id,
            p_month: `${selection.month}-01`,
            ...(selection.property && { p_scope: selection.property }),
          });
    const result = await query.abortSignal(AbortSignal.timeout(20_000));
    if (result.error) return unavailable();
    if (result.data === null) return error("Worksheet unavailable.", 404);

    const parsed = exportReport.safeParse(result.data);
    if (!parsed.success) return unavailable();
    if ("too_large" in parsed.data) {
      return error("This selection exceeds the worksheet download limit.", 413);
    }
    const { month: monthStart, rows, count, scope } = parsed.data;
    const month = rentalIncomeMonth(monthStart.slice(0, 7));
    if (
      !month ||
      rows.length !== count ||
      rows.some((row) => !row.received_on.startsWith(`${month}-`)) ||
      (selection.kind === "live" &&
        (month !== selection.month || scope !== selection.property))
    ) {
      return unavailable();
    }
    const csv = toCsv(
      [
        "Received date (EAT)",
        "Rent month",
        "Property",
        "Unit",
        "Rent received",
        "Currency",
        "Source",
        "Currency evidence",
        "Needs review",
      ],
      rows.map((row) => [
        row.received_on,
        row.period,
        safeWorksheetLabel(row.property_label),
        safeWorksheetLabel(row.unit_label),
        row.amount,
        "KES",
        row.source === "palpluss"
          ? "Verified Palpluss"
          : "Confirmed ledger entry",
        currencyEvidence[row.currency_basis],
        row.needs_review ? "Yes" : "No",
      ]),
    );

    const reviewed =
      selection.kind === "reviewed"
        ? `-reviewed-${selection.revision.slice(0, 8)}`
        : "";
    return new Response(`${csv}\r\n`, {
      headers: {
        ...privateHeaders,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="rent-received-${month}${reviewed}.csv"`,
      },
    });
  } catch {
    return unavailable();
  }
}
