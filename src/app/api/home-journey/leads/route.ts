import { createAdminClient } from "@/lib/supabase/admin";
import {
  boundedJson,
  trustedBrowserRequest,
} from "@/lib/security/browser-json";
import { createRateLimiter, getClientIp } from "@/lib/security/rate-limit";
import {
  homeJourneyLeadResultSchema,
  homeJourneyLeadSchema,
} from "@/lib/find-my-home/lead";

export const runtime = "nodejs";

const maxBody = 16_384;
const clientLimit = createRateLimiter({
  windowMs: 15 * 60_000,
  max: 12,
  name: "home-journey-lead-requests",
});
const machineLimit = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  name: "home-journey-lead-machine",
});

function reply(data: object, status = 200, headers?: Record<string, string>) {
  return Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

const invalid = { error: "Check your contact details and try again." };
const unavailable = {
  error: "We couldn’t send your request right now. Try again in a moment.",
};

export async function POST(request: Request) {
  if (!trustedBrowserRequest(request)) return reply(invalid, 403);
  if (
    !clientLimit.check(getClientIp(request.headers)).allowed ||
    !machineLimit.check("all").allowed
  ) {
    return reply(
      { error: "Too many requests. Wait a few minutes and try again." },
      429,
      { "Retry-After": "900" },
    );
  }

  const parsed = homeJourneyLeadSchema.safeParse(
    await boundedJson(request, maxBody),
  );
  if (!parsed.success) return reply(invalid, 422);
  const value = parsed.data;

  try {
    // The table has no anon/authenticated privileges or policies. This
    // service-role call can invoke only the narrow submission RPC; it never
    // exposes a general table client to the browser.
    const outcome = await createAdminClient()
      .rpc("submit_home_journey_lead", {
        p_lead: {
          lead_type: value.lead_type,
          intent: value.intent,
          listing_id: value.listing_id ?? null,
          name: value.name,
          email: value.email || null,
          phone: value.phone || null,
          message: value.message || null,
          criteria: { ...value.criteria, intent: value.intent },
        },
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const result = homeJourneyLeadResultSchema.safeParse(outcome.data);
    if (outcome.error || !result.success) return reply(unavailable, 503);

    switch (result.data.status) {
      case "created":
        return reply(
          { success: true, reference: result.data.id },
          201,
        );
      case "rate_limited":
        return reply(
          { error: "Too many requests for this contact. Try again tomorrow." },
          429,
          { "Retry-After": "86400" },
        );
      case "unavailable":
        return reply(
          { error: "This property is no longer accepting requests." },
          409,
        );
      case "invalid":
        return reply(invalid, 422);
    }
    return reply(unavailable, 503);
  } catch {
    return reply(unavailable, 503);
  }
}
