// =============================================================================
// MITASAFI: QUOTE ACCEPT API ROUTE
// =============================================================================
// POST /api/services/jobs/[id]/quotes/[quoteId]/accept
// Customer accepts a provider's quote via API (alternative to server action).
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  acceptBookingQuote,
  quoteOfferVersion,
} from "@/lib/services/booking-quote-acceptance";

const acceptQuoteBody = z.object({ offerVersion: quoteOfferVersion });

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string; quoteId: string }> },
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

    const body = acceptQuoteBody.safeParse(
      await request.json().catch(() => null),
    );
    if (!body.success) {
      return NextResponse.json(
        { error: "Review the latest quote and provide its offerVersion." },
        { status: 428 },
      );
    }

    const result = await acceptBookingQuote(
      createAdminClient(),
      bookingId,
      quoteId,
      user.id,
      body.data.offerVersion,
    );

    if (!result.success)
      return NextResponse.json(
        {
          error: result.message,
          ...(result.quoteChanged && { code: "quote_changed" }),
        },
        { status: result.status },
      );

    return NextResponse.json({ success: true });
  } catch {
    console.error("[API] Quote acceptance failed.");
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
