import { z } from "zod";
import { rentEtimsCreditNoteDocument } from "@/lib/landlord/rent-etims-credit-notes";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  getRentEtimsConnector,
  readRentEtimsCreditNoteDocument,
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
  status("Couldn’t download the credit note. Try again in a moment.", 503);
const missing = () => status("Credit note unavailable.", 404);

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ noteId: string }> },
) {
  const note = uuid.safeParse((await params).noteId);
  if (!note.success) return missing();

  try {
    const { data, error } = await (await createClient()).auth.getUser();
    if (error || !data.user)
      return status("Sign in to view credit notes.", 401);

    const entitlement = await createAdminClient()
      .rpc("get_rent_etims_credit_note_document", {
        p_actor_id: data.user.id,
        p_note_id: note.data,
      })
      .abortSignal(AbortSignal.timeout(5_000));
    if (entitlement.error) return unavailable();
    if (entitlement.data === null) return missing();
    const document = rentEtimsCreditNoteDocument.safeParse(entitlement.data);
    if (!document.success || document.data.id !== note.data.toLowerCase())
      return unavailable();

    const connector = getRentEtimsConnector();
    if (!connector) return unavailable();
    const pdf = await readRentEtimsCreditNoteDocument(connector, document.data);
    if (!pdf) return unavailable();

    return new Response(pdf, {
      headers: {
        ...privateHeaders,
        "Content-Type": "application/pdf",
        "Content-Disposition":
          'attachment; filename="rent-tax-credit-note.pdf"',
      },
    });
  } catch {
    return unavailable();
  }
}
