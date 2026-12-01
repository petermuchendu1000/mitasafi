// =============================================================================
// MITASAFI: QUOTE QUERIES
// =============================================================================
// Server-side data-access functions for the booking_quotes table.
// Uses createClient() for RLS-respecting reads, createAdminClient() for writes.
// =============================================================================

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import type { BookingQuote, QuoteWithDetails } from "@/types/bookings";

// =============================================================================
// GET QUOTES FOR A BOOKING
// =============================================================================

/**
 * Fetch all quotes for a specific booking.
 * Returns quotes ordered by creation time (newest first).
 * Caller must be the booking's customer or the assigned provider.
 */
export async function getQuotesByBookingId(
  bookingId: string
): Promise<{ quotes: BookingQuote[]; error: string | null }> {
  try {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from("booking_quotes")
      .select("*")
      .eq("booking_id", bookingId)
      .order("created_at", { ascending: false });

    if (error) {
      console.error("[Quotes] getQuotesByBookingId error:", error);
      return { quotes: [], error: error.message };
    }

    return { quotes: (data ?? []) as BookingQuote[], error: null };
  } catch (err) {
    console.error("[Quotes] getQuotesByBookingId unexpected error:", err);
    return {
      quotes: [],
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

// =============================================================================
// GET ACTIVE QUOTE FOR A BOOKING
// =============================================================================

/**
 * Fetch the current (non-superseded) quote for a booking.
 * Returns null if no active quote exists.
 */
export async function getActiveQuoteForBooking(
  bookingId: string
): Promise<{ quote: BookingQuote | null; error: string | null }> {
  try {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from("booking_quotes")
      .select("*")
      .eq("booking_id", bookingId)
      .is("superseded_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("[Quotes] getActiveQuoteForBooking error:", error);
      return { quote: null, error: error.message };
    }

    return { quote: data as BookingQuote | null, error: null };
  } catch (err) {
    console.error("[Quotes] getActiveQuoteForBooking unexpected error:", err);
    return {
      quote: null,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

// =============================================================================
// GET SINGLE QUOTE BY ID
// =============================================================================

export async function getQuoteById(
  quoteId: string
): Promise<{ quote: BookingQuote | null; error: string | null }> {
  try {
    const supabase = await createClient();

    const { data, error } = await supabase
      .from("booking_quotes")
      .select("*")
      .eq("id", quoteId)
      .single();

    if (error) {
      console.error("[Quotes] getQuoteById error:", error);
      return { quote: null, error: error.message };
    }

    return { quote: data as BookingQuote | null, error: null };
  } catch (err) {
    console.error("[Quotes] getQuoteById unexpected error:", err);
    return {
      quote: null,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

// =============================================================================
// GET PROVIDER'S QUOTES (for /dashboard/provider/quotes list)
// =============================================================================

export type ProviderQuoteFilter =
  | "all"
  | "pending"
  | "accepted"
  | "rejected"
  | "expired";

function providerQuoteCondition(filter: ProviderQuoteFilter, asOf: string) {
  const waiting = "status.in.(sent,viewed)";
  switch (filter) {
    case "pending":
      return `and(${waiting},or(valid_until.is.null,valid_until.gte."${asOf}"))`;
    case "expired":
      return `status.eq.expired,and(${waiting},valid_until.lt."${asOf}")`;
    case "accepted":
    case "rejected":
      return `status.eq.${filter}`;
    default:
      return null;
  }
}

export interface GetProviderQuotesParams {
  providerId: string;
  filter: ProviderQuoteFilter;
  asOf: Date;
  page?: number;
  pageSize?: number;
}

export interface GetProviderQuotesResult {
  quotes: QuoteWithDetails[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
    hasMore: boolean;
  };
  error: string | null;
  errorCode?: string;
}

/**
 * Fetch all quotes created by a provider, with booking + service + customer.
 * Used by the provider's quotes list dashboard page.
 */
export async function getProviderQuotes(
  params: GetProviderQuotesParams,
): Promise<GetProviderQuotesResult> {
  const { providerId, filter, asOf, page = 1, pageSize = 10 } = params;
  const offset = (page - 1) * pageSize;

  const emptyResult: GetProviderQuotesResult = {
    quotes: [],
    pagination: { page, pageSize, total: 0, totalPages: 0, hasMore: false },
    error: null,
  };

  try {
    const supabase = await createClient();

    let query = supabase
      .from("booking_quotes")
      .select(
        `
        *,
        booking:bookings!booking_id (
          id,
          customer_id,
          provider_id,
          status,
          service_id,
          customer_notes,
          created_at,
          service:services!service_id (id, name)
        )
        `,
        { count: "exact" },
      )
      .eq("provider_id", providerId)
      .is("superseded_at", null)
      .order("sent_at", { ascending: false, nullsFirst: false })
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + pageSize - 1);

    const condition = providerQuoteCondition(filter, asOf.toISOString());
    if (condition) query = query.or(condition);

    const { data, error, count } = await query;

    if (error) {
      console.error("[Quotes] getProviderQuotes error:", error);
      return { ...emptyResult, error: error.message, errorCode: error.code };
    }

    const total = count ?? 0;
    const totalPages = Math.ceil(total / pageSize);
    const quotes = (data ?? []) as QuoteWithDetails[];
    const customerIds = [
      ...new Set(
        quotes.flatMap(({ booking }) =>
          booking?.customer_id ? [booking.customer_id] : [],
        ),
      ),
    ];
    const names = new Map<string, string | null>();
    if (customerIds.length) {
      const { data: profiles, error: profileError } = await supabase
        .from("profiles_public")
        .select("id, full_name")
        .in("id", customerIds);
      if (profileError)
        console.error("[Quotes] customer name lookup failed:", profileError);
      for (const profile of profiles ?? []) {
        if (profile.id) names.set(profile.id, profile.full_name);
      }
    }

    return {
      quotes: quotes.map((quote) => ({
        ...quote,
        customer: {
          full_name: names.get(quote.booking?.customer_id ?? "") ?? null,
        },
      })),
      pagination: {
        page,
        pageSize,
        total,
        totalPages,
        hasMore: page < totalPages,
      },
      error: null,
    };
  } catch (err) {
    console.error("[Quotes] getProviderQuotes unexpected error:", err);
    return {
      ...emptyResult,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}

// =============================================================================
// GET PROVIDER QUOTE COUNTS (for dashboard badges)
// =============================================================================

export async function getProviderQuoteCounts(
  providerId: string,
  asOf: Date,
): Promise<Partial<Record<ProviderQuoteFilter, number>>> {
  try {
    const supabase = await createClient();
    const filters: ProviderQuoteFilter[] = [
      "all",
      "pending",
      "accepted",
      "rejected",
      "expired",
    ];
    const now = asOf.toISOString();
    const entries = await Promise.all(
      filters.map(async (filter) => {
        let query = supabase
          .from("booking_quotes")
          .select("id", { count: "exact", head: true })
          .eq("provider_id", providerId)
          .is("superseded_at", null);
        const condition = providerQuoteCondition(filter, now);
        if (condition) query = query.or(condition);
        const { count } = await query;
        return [filter, count ?? undefined] as const;
      }),
    );
    return Object.fromEntries(entries);
  } catch {
    return {};
  }
}

// =============================================================================
// MARK QUOTE AS VIEWED (customer opened the quote)
// =============================================================================

/**
 * Mark a quote as viewed (sets viewed_at timestamp and status to 'viewed').
 * Only updates if the quote hasn't been viewed yet.
 * Uses admin client because the customer viewing may not have write RLS.
 */
export async function markQuoteAsViewed(
  quoteId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const admin = createAdminClient();

    const { error } = await admin
      .from("booking_quotes")
      .update({
        status: "viewed",
        viewed_at: new Date().toISOString(),
      })
      .eq("id", quoteId)
      .eq("status", "sent")       // Only update if still in 'sent' status
      .is("viewed_at", null);     // Only update if not already viewed

    if (error) {
      console.error("[Quotes] markQuoteAsViewed error:", error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err) {
    console.error("[Quotes] markQuoteAsViewed unexpected error:", err);
    return {
      success: false,
      error: err instanceof Error ? err.message : "Unknown error",
    };
  }
}
