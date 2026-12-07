import "server-only";

import { z } from "zod";
import {
  hasMeasurementQuota,
  isMeasurementJson,
  readMeasurementPayload,
  sameMeasurementOrigin,
  skipMeasurement,
} from "@/lib/analytics/signal-request";
import { socialDestination } from "@/lib/analytics/social-links";
import { createAdminClient } from "@/lib/supabase/admin";
import { SOCIAL_PLATFORMS } from "@/types/provider-profile";

const socialClick = z
  .object({
    provider_id: z.string().uuid(),
    platform: z
      .string()
      .refine((value) => SOCIAL_PLATFORMS.some(({ key }) => key === value)),
  })
  .strict();

const responseHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};

async function getPublishedDestination(
  admin: ReturnType<typeof createAdminClient>,
  click: z.infer<typeof socialClick>,
) {
  const { data, error } = await admin
    .from("service_providers")
    .select("social_links")
    .eq("id", click.provider_id)
    .eq("account_status", "active")
    .eq("is_active", true)
    .abortSignal(AbortSignal.timeout(1500))
    .maybeSingle();
  if (
    error ||
    !data?.social_links ||
    typeof data.social_links !== "object" ||
    Array.isArray(data.social_links)
  )
    return null;
  return socialDestination(data.social_links[click.platform]);
}

export async function POST(request: Request) {
  if (!sameMeasurementOrigin(request))
    return new Response(null, { status: 403, headers: responseHeaders });
  if (skipMeasurement(request.headers))
    return new Response(null, { status: 204, headers: responseHeaders });
  if (!isMeasurementJson(request.headers))
    return new Response(null, { status: 415, headers: responseHeaders });
  if (!hasMeasurementQuota(request.headers))
    return new Response(null, { status: 429, headers: responseHeaders });

  const click = socialClick.safeParse(
    await readMeasurementPayload(request.body),
  );
  if (!click.success)
    return new Response(null, { status: 400, headers: responseHeaders });

  try {
    const admin = createAdminClient();
    const destination = await getPublishedDestination(admin, click.data);
    if (destination) {
      // The provider dashboard needs only the platform and click date.
      // Persist the published origin to satisfy the existing required column.
      await admin
        .from("social_link_clicks")
        .insert({
          provider_id: click.data.provider_id,
          platform: click.data.platform,
          destination_url: destination.origin,
        })
        .abortSignal(AbortSignal.timeout(1500));
    }
  } catch {
    // Clicking a provider's external link should work during an analytics outage.
  }
  return new Response(null, { status: 204, headers: responseHeaders });
}

/** Old links still resolve to the published destination. Redirects never record clicks. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const click = socialClick.safeParse({
    provider_id: searchParams.get("provider_id"),
    platform: searchParams.get("platform"),
  });
  let location = "/";
  if (click.success && hasMeasurementQuota(request.headers)) {
    try {
      const destination = await getPublishedDestination(
        createAdminClient(),
        click.data,
      );
      if (destination) location = destination.href;
    } catch {
      // The legacy URL can still recover to the marketplace home page.
    }
  }
  return new Response(null, {
    status: 302,
    headers: { ...responseHeaders, Location: location },
  });
}
