// =============================================================================
// API: GET /api/services/providers/me
// =============================================================================
// Returns the authenticated user's own provider profile with full details.
// Uses cached queries to avoid redundant auth lookups. Returns 401 if not
// authenticated, 404 if the user has no provider record.
// =============================================================================

import { NextResponse } from "next/server";
import { getCachedUser } from "@/lib/cache/queries";
import { getOwnProviderByUserId } from "@/lib/services/providers";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // 1. Authenticate
    const { user, error: authError } = await getCachedUser();
    if (authError || !user) {
      return NextResponse.json(
        { error: "Authentication required" },
        { status: 401 }
      );
    }

    const { provider, error } = await getOwnProviderByUserId(user.id);
    if (error === "Provider not found") {
      return NextResponse.json(
        { error: "No provider profile found for this user" },
        { status: 404 }
      );
    }

    if (error || !provider) {
      return NextResponse.json(
        { error: "Couldn’t load your provider profile." },
        { status: 500 }
      );
    }

    return NextResponse.json(
      { provider },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    console.error("[/providers/me] Unhandled error:", error);
    return NextResponse.json(
      { error: error instanceof Error ? error.message : "Internal server error" },
      { status: 500 }
    );
  }
}
