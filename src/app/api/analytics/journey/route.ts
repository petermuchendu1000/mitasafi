import "server-only";

import { z } from "zod";
import {
  isJourneyBucket,
  journeyActiveMaxSeconds,
  journeyKinds,
  journeySurfaces,
} from "@/lib/analytics/journey";
import {
  allowsJourneyMeasurement,
  hasMeasurementQuota,
  isMeasurementJson,
  logMeasurementFailure,
  readMeasurementPayload,
  sameMeasurementOrigin,
} from "@/lib/analytics/signal-request";
import { createAdminClient } from "@/lib/supabase/admin";

const observationSchema = z
  .object({
    surface: z.enum(journeySurfaces),
    kind: z.enum(journeyKinds),
    bucket: z.string().max(24),
    value: z.number().int().min(1).max(journeyActiveMaxSeconds),
  })
  .strict()
  .refine(
    ({ kind, bucket, value }) =>
      isJourneyBucket(kind, bucket) && (kind === "active" || value === 1),
  );

function reply(status: number) {
  return new Response(null, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!sameMeasurementOrigin(request)) return reply(403);
  if (!allowsJourneyMeasurement(request.headers)) return reply(204);
  if (!isMeasurementJson(request.headers)) return reply(415);
  if (!hasMeasurementQuota(request.headers)) {
    logMeasurementFailure("journey", "throttled");
    return reply(429);
  }

  const observation = observationSchema.safeParse(
    await readMeasurementPayload(request.body),
  );
  if (!observation.success) return reply(400);
  const { surface, kind, bucket, value } = observation.data;

  try {
    const { error } = await createAdminClient()
      .rpc("record_marketplace_journey", {
        p_surface: surface,
        p_kind: kind,
        p_bucket: bucket,
        p_value: value,
      })
      .abortSignal(AbortSignal.timeout(2_000));
    if (!error) return reply(204);
  } catch {
    // Only the fixed failure state is logged.
  }
  logMeasurementFailure("journey", "write_failed");
  return reply(503);
}
