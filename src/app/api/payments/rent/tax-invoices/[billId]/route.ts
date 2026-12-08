import { z } from "zod";
import { rentEtimsDocument } from "@/lib/landlord/rent-etims";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  getRentEtimsConnector,
  readRentEtimsDocument,
} from "@/lib/tax/rent-etims-provider";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 20;

const uuid = z.string().uuid();
const privateHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "sandbox",
};

function status(message: string, code: number) {
  return new Response(message, { status: code, headers: privateHeaders });
}

const unavailable = () =>
  status("Couldn’t download the tax invoice. Try again in a moment.", 503);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ billId: string }> },
) {
  const bill = uuid.safeParse((await params).billId);
  if (!bill.success) return status("Tax invoice unavailable.", 404);

  try {
    const { data, error } = await (await createClient()).auth.getUser();
    if (error || !data.user)
      return status("Sign in to view tax invoices.", 401);

    const entitlement = await createAdminClient()
      .rpc("get_rent_etims_document", {
        p_actor_id: data.user.id,
        p_bill_id: bill.data,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (entitlement.error) return unavailable();
    if (entitlement.data === null)
      return status("Tax invoice unavailable.", 404);
    const document = rentEtimsDocument.safeParse(entitlement.data);
    if (!document.success) return unavailable();

    const connector = getRentEtimsConnector();
    if (!connector) return unavailable();
    const pdf = await readRentEtimsDocument(connector, document.data);
    if (!pdf) return unavailable();

    return new Response(new Uint8Array(pdf), {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition": 'attachment; filename="rent-tax-invoice.pdf"',
      },
    });
  } catch {
    return unavailable();
  }
}
