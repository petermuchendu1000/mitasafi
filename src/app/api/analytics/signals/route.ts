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
  readMeasurementPayload,
  sameMeasurementOrigin,
  skipMeasurement,
} from "@/lib/analytics/signal-request";
import { createAdminClient } from "@/lib/supabase/admin";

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
  if (!hasMeasurementQuota(request.headers)) return reply(429);

  const signal = signalSchema.safeParse(
    await readMeasurementPayload(request.body),
  );
  if (!signal.success) return reply(400);

  try {
    const { error } = await createAdminClient()
      .rpc("record_marketplace_signal", {
        p_surface: signal.data.surface,
        p_event: signal.data.event,
      })
      .abortSignal(AbortSignal.timeout(2000));
    return reply(error ? 503 : 204);
  } catch {
    return reply(503);
  }
}
