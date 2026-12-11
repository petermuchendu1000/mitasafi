import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  boundedJson,
  trustedBrowserRequest,
} from "@/lib/security/browser-json";
import { createRateLimiter, getClientIp } from "@/lib/security/rate-limit";
import { listingWaitlistEmailConfigured } from "@/lib/listing-waitlist/delivery";
import { listingWaitlistLinksConfigured } from "@/lib/listing-waitlist/action-links";

const uuid = z.string().uuid();
const contact = z.object({
  listing_id: uuid,
  email: z
    .string()
    .trim()
    .max(254)
    .email()
    .transform((email) => email.toLowerCase()),
});
const joined = z.object({
  status: z.enum([
    "waiting",
    "confirmation_needed",
    "available",
    "unavailable",
    "rate_limited",
  ]),
});
const ownerStatus = z.object({
  status: z.enum([
    "none",
    "waiting",
    "confirmation_needed",
    "notified",
    "delivery_unavailable",
  ]),
});
const ipLimit = createRateLimiter({
  windowMs: 900_000,
  max: 18,
  name: "listing-waitlist",
});
const machineLimit = createRateLimiter({
  windowMs: 60_000,
  max: 120,
  name: "listing-waitlist-machine",
});
const unavailable = {
  error: "We couldn’t update the alert right now. Try again in a moment.",
};
const invalid = { error: "Check your alert details and try again." };
const signIn = { error: "Sign in to manage your alert." };
const pending = { status: "confirmation_needed" };
const limited = { error: "You’ve reached the alert limit. Try again later." };

function reply(value: object, status = 200, headers?: Record<string, string>) {
  return Response.json(value, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

function listingId(request: Request) {
  return uuid.safeParse(new URL(request.url).searchParams.get("listing_id"));
}

async function viewer() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error && error.name !== "AuthSessionMissingError") throw error;
  return user;
}

export async function POST(request: Request) {
  if (!trustedBrowserRequest(request)) return reply(invalid, 403);
  if (
    !ipLimit.check(getClientIp(request.headers)).allowed ||
    !machineLimit.check("all").allowed
  ) {
    return reply(limited, 429, { "Retry-After": "900" });
  }
  const parsed = contact.safeParse(await boundedJson(request, 2_048));
  if (!parsed.success) return reply(invalid, 422);
  if (!listingWaitlistLinksConfigured() || !listingWaitlistEmailConfigured())
    return reply(unavailable, 503);

  try {
    const user = await viewer();
    const result = await createAdminClient()
      .rpc("join_listing_waitlist", {
        p_listing_id: parsed.data.listing_id,
        p_email: parsed.data.email,
        ...(user && { p_actor_id: user.id }),
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const outcome = joined.safeParse(result.data);
    if (result.error || !outcome.success) return reply(unavailable, 503);
    switch (outcome.data.status) {
      case "available":
        return reply(
          {
            code: "listing_available",
            error: "This rental is back on MitaSafi.",
          },
          409,
        );
      case "unavailable":
        return reply({ error: "This rental alert is unavailable." }, 404);
      case "rate_limited":
        return user
          ? reply(limited, 429, { "Retry-After": "900" })
          : reply(pending, 202);
      case "waiting":
        return user ? reply({ status: "waiting" }) : reply(pending, 202);
      case "confirmation_needed":
        return reply(pending, 202);
    }
  } catch {
    return reply(unavailable, 503);
  }
}

export async function GET(request: Request) {
  const id = listingId(request);
  if (!id.success) return reply(invalid, 422);
  try {
    const user = await viewer();
    if (!user) return reply(signIn, 401);
    const result = await createAdminClient()
      .rpc("get_listing_waitlist_status", {
        p_listing_id: id.data,
        p_actor_id: user.id,
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const status = ownerStatus.safeParse(result.data);
    return result.error || !status.success
      ? reply(unavailable, 503)
      : reply(status.data);
  } catch {
    return reply(unavailable, 503);
  }
}

export async function DELETE(request: Request) {
  if (!trustedBrowserRequest(request)) return reply(invalid, 403);
  const id = listingId(request);
  if (!id.success) return reply(invalid, 422);
  try {
    const user = await viewer();
    if (!user) return reply(signIn, 401);
    const result = await createAdminClient()
      .rpc("leave_listing_waitlist", {
        p_listing_id: id.data,
        p_actor_id: user.id,
      })
      .abortSignal(AbortSignal.timeout(4_000));
    const stopped = z
      .object({ status: z.literal("stopped") })
      .safeParse(result.data);
    if (result.error || !stopped.success) return reply(unavailable, 503);
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  } catch {
    return reply(unavailable, 503);
  }
}
