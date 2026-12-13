// =============================================================================
// MITASAFI: QUOTE API ROUTES — GET / POST
// =============================================================================
// GET  /api/services/jobs/[id]/quotes — List quotes for a booking
// POST /api/services/jobs/[id]/quotes — Create a new quote (provider)
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getQuotesByBookingId } from "@/lib/services/quotes";
import { sendServiceQuote } from "@/lib/services/quote-submission";

// =============================================================================
// GET — List quotes for a booking
// =============================================================================

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: bookingId } = await params;

    // Authenticate
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Verify the user has access to this booking (customer or provider)
    const admin = createAdminClient();
    const { data: booking } = await admin
      .from("bookings")
      .select("id, customer_id, provider_id")
      .eq("id", bookingId)
      .single();

    if (!booking) {
      return NextResponse.json({ error: "Booking not found" }, { status: 404 });
    }

    // Check access: must be customer or the provider's user
    let hasAccess = booking.customer_id === user.id;

    if (!hasAccess && booking.provider_id) {
      const { data: provider } = await admin
        .from("service_providers")
        .select("user_id")
        .eq("id", booking.provider_id)
        .single();

      hasAccess = provider?.user_id === user.id;
    }

    if (!hasAccess) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Fetch quotes
    const { quotes, error } = await getQuotesByBookingId(bookingId);

    if (error) {
      return NextResponse.json({ error }, { status: 500 });
    }

    return NextResponse.json({
      quotes: quotes.map((quote) => ({
        ...quote,
        offerVersion: quote.offer_version ?? quote.id,
      })),
    });
  } catch (err) {
    console.error("[API] GET /quotes error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

// =============================================================================
// POST — Send a new quote (provider only)
// =============================================================================

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const { id: bookingId } = await params;
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user)
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const input: unknown = await request.json().catch(() => null);
    const result = await sendServiceQuote(bookingId, user.id, input, false);
    if (!result.success) {
      return NextResponse.json(
        { error: result.error },
        { status: result.status },
      );
    }
    return NextResponse.json(
      {
        quote: {
          ...result.quote,
          offerVersion: result.quote.offer_version ?? result.quote.id,
        },
      },
      { status: 201 },
    );
  } catch {
    console.error("[API] Couldn’t send the service quote.");
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
