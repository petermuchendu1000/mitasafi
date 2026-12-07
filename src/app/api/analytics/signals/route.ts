import "server-only";

import { z } from "zod";
import {
  isMarketplaceSignalPair,
  marketplaceSignalEvents,
  marketplaceSignalSurfaces,
} from "@/lib/analytics/signals";
import {
  hasMeasurementQuota,
  isMeasurementJson,
  logMeasurementFailure,
  readMeasurementPayload,
  sameMeasurementOrigin,
  skipMeasurement,
} from "@/lib/analytics/signal-request";
import { createAdminClient } from "@/lib/supabase/admin";
import { measurementDevice } from "@/lib/analytics/device-class";

const signalSchema = z
  .object({
    surface: z.enum(marketplaceSignalSurfaces),
    event: z.enum(marketplaceSignalEvents),
  })
  .strict()
  .refine(({ surface, event }) => isMarketplaceSignalPair(surface, event));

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
    logMeasurementFailure("baseline", "throttled");
    return reply(429);
  }

  const signal = signalSchema.safeParse(
    await readMeasurementPayload(request.body),
  );
  if (!signal.success) return reply(400);

  try {
    const admin = createAdminClient();
    const args = { p_surface: signal.data.surface, p_event: signal.data.event };
    const deadline = AbortSignal.timeout(2000);
    let { error } = await admin
      .rpc("record_marketplace_signal", {
        ...args,
        p_device: measurementDevice(request.headers),
      })
      .abortSignal(deadline);
    // PostgREST could not resolve the new signature, so no write took place.
    // Keep recording daily counts while the migration or schema reload catches up.
    if (error?.code === "PGRST202") {
      const legacy = await admin
        .rpc("record_marketplace_signal", args)
        .abortSignal(deadline);
      error = legacy.error;
    }
    if (!error) return reply(204);
  } catch {
    // Only the fixed failure state is logged.
  }
  logMeasurementFailure("baseline", "write_failed");
  return reply(503);
}
