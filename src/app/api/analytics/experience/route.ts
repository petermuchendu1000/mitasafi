import "server-only";

import { z } from "zod";
import {
  experienceMetrics,
  isExperienceBucket,
} from "@/lib/analytics/experience";
import { journeySurfaces } from "@/lib/analytics/journey";
import { measurementDevice } from "@/lib/analytics/device-class";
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
    metric: z.enum(experienceMetrics),
    bucket: z.string().max(20),
  })
  .strict()
  .refine(({ metric, bucket }) => isExperienceBucket(metric, bucket));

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
    logMeasurementFailure("experience", "throttled");
    return reply(429);
  }

  const observation = observationSchema.safeParse(
    await readMeasurementPayload(request.body),
  );
  if (!observation.success) return reply(400);
  const { surface, metric, bucket } = observation.data;

  try {
    const { error } = await createAdminClient()
      .rpc("record_marketplace_experience", {
        p_surface: surface,
        p_device: measurementDevice(request.headers),
        p_metric: metric,
        p_bucket: bucket,
      })
      .abortSignal(AbortSignal.timeout(2_000));
    if (!error) return reply(204);
  } catch {
    // Report a fixed collector state, never the request or upstream error.
  }
  logMeasurementFailure("experience", "write_failed");
  return reply(503);
}
