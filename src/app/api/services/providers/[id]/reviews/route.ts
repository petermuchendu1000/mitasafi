// =============================================================================
// API: GET /api/services/providers/[id]/reviews
// =============================================================================
// Fetch paginated reviews for a service provider.
// Returns enriched reviews with reviewer profiles and helpful-vote counts,
// matching the same shape used by the server-rendered provider page.
//
// Query params:
//   page      – 1-based page number up to 10,000 (default 1)
//   pageSize  – items per page between 1 and 50 (default 10)
//   sortBy    – newest | oldest | highest | lowest (default newest)
//   rating    – filter to a single star rating 1-5 (optional)
// =============================================================================

import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getProviderReviewsWithVotes } from "@/lib/services/reviews";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

type RouteParams = Promise<{ id: string }>;

const providerIdSchema = z.string().uuid();
const sortOrder = z.enum(["newest", "oldest", "highest", "lowest"]);
const noCache = { "Cache-Control": "private, no-store" };

function parsePositiveInt(value: string | null, limit: number) {
  if (value === null || !/^[1-9]\d*$/.test(value)) return null;
  const number = Number(value);
  return number <= limit ? number : null;
}

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: noCache });
}

export async function GET(
  request: NextRequest,
  { params }: { params: RouteParams }
) {
  try {
    const providerId = providerIdSchema.safeParse((await params).id);
    if (!providerId.success) {
      return fail("Enter a valid provider ID.", 400);
    }

    const { searchParams } = request.nextUrl;
    const page = parsePositiveInt(searchParams.get("page") ?? "1", 10_000);
    const pageSize = parsePositiveInt(searchParams.get("pageSize") ?? "10", 50);
    const rating = searchParams.get("rating");
    const ratingFilter = parsePositiveInt(rating, 5);
    const sortBy = sortOrder.safeParse(searchParams.get("sortBy") ?? "newest");
    if (!page || !pageSize || (rating !== null && !ratingFilter) || !sortBy.success) {
      return fail("Check the review page and filters.", 400);
    }

    const supabase = await createClient();
    const { data: provider, error } = await supabase
      .from("service_providers")
      .select("id")
      .eq("id", providerId.data)
      .eq("account_status", "active")
      .maybeSingle();
    if (error) return fail("Couldn’t load reviews. Try again.", 503);
    if (!provider) return fail("Provider not found.", 404);

    const result = await getProviderReviewsWithVotes(
      { providerId: provider.id, page, pageSize, sortBy: sortBy.data, ratingFilter },
      true,
    );
    if (result.errorCode === "PGRST103") {
      return fail("This review page is no longer available.", 416);
    }
    if (result.errorCode) return fail("Couldn’t load reviews. Try again.", 503);

    return NextResponse.json(result, { headers: noCache });
  } catch (error) {
    console.error("Error in GET /api/services/providers/[id]/reviews:", error);
    return fail("Couldn’t load reviews. Try again.", 503);
  }
}
