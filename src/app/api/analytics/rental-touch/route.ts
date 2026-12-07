import "server-only";

import { z } from "zod";
import { rentalTouchMetrics } from "@/lib/analytics/rental-touch";
import {
  hasMeasurementQuota,
  isMeasurementJson,
  logMeasurementFailure,
  readMeasurementPayload,
  sameMeasurementOrigin,
  skipMeasurement,
} from "@/lib/analytics/signal-request";
import { createAdminClient } from "@/lib/supabase/admin";

const schema = z
  .object({
    listingId: z.string().uuid(),
    metric: z.enum(rentalTouchMetrics),
  })
  .strict();

function reply(status: number) {
  return new Response(null, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!sameMeasurementOrigin(request)) return reply(403);
  if (skipMeasurement(request.headers)) return reply(204);
  if (!isMeasurementJson(request.headers)) return reply(415);
  if (!hasMeasurementQuota(request.headers)) {
    logMeasurementFailure("rental_touch", "throttled");
    return reply(429);
  }

  const parsed = schema.safeParse(await readMeasurementPayload(request.body));
  if (!parsed.success) return reply(400);

  try {
    const { error } = await createAdminClient()
      .rpc("record_rental_marketplace_touch", {
        p_listing_id: parsed.data.listingId,
        p_metric: parsed.data.metric,
      })
      .abortSignal(AbortSignal.timeout(2_000));
    if (!error) return reply(204);
  } catch {
    // Log only the fixed collector state.
  }
  logMeasurementFailure("rental_touch", "write_failed");
  return reply(503);
}
