// =============================================================================
// MITASAFI: QUOTE ACCEPT API ROUTE
// =============================================================================
// POST /api/services/jobs/[id]/quotes/[quoteId]/accept
// Customer accepts a provider's quote via API (alternative to server action).
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { acceptBookingQuote } from "@/lib/services/booking-quote-acceptance";

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string; quoteId: string }> }
) {
  try {
    const { id: bookingId, quoteId } = await params;

    // Authenticate
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const result = await acceptBookingQuote(
      createAdminClient(),
      bookingId,
      quoteId,
      user.id,
    );

    if (!result.success)
      return NextResponse.json(
        { error: result.message },
        { status: result.status },
      );

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("[API] POST /accept error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
