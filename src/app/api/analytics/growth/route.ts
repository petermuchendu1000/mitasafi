import "server-only";

import { z } from "zod";
import {
  growthEnabledValue,
  growthKinds,
  growthPreferenceHeader,
  isGrowthBucket,
} from "@/lib/analytics/growth";
import {
  hasMeasurementQuota,
  isMeasurementJson,
  logMeasurementFailure,
  readMeasurementPayload,
  sameMeasurementOrigin,
  skipMeasurement,
} from "@/lib/analytics/signal-request";
import { createAdminClient } from "@/lib/supabase/admin";

const observationSchema = z
  .object({ kind: z.enum(growthKinds), bucket: z.string().max(38) })
  .strict()
  .refine(({ kind, bucket }) => isGrowthBucket(kind, bucket));

function reply(status: number) {
  return new Response(null, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export async function POST(request: Request) {
  if (!sameMeasurementOrigin(request)) return reply(403);
  if (
    skipMeasurement(request.headers) ||
    request.headers.get(growthPreferenceHeader) !== growthEnabledValue
  )
    return reply(204);
  if (!isMeasurementJson(request.headers)) return reply(415);
  if (!hasMeasurementQuota(request.headers)) {
    logMeasurementFailure("growth", "throttled");
    return reply(429);
  }

  const parsed = observationSchema.safeParse(
    await readMeasurementPayload(request.body),
  );
  if (!parsed.success) return reply(400);

  try {
    const { error } = await createAdminClient()
      .rpc("record_marketplace_growth", {
        p_kind: parsed.data.kind,
        p_bucket: parsed.data.bucket,
      })
      .abortSignal(AbortSignal.timeout(2_000));
    if (!error) return reply(204);
  } catch {
    // This records only a fixed collector state in the process log.
  }
  logMeasurementFailure("growth", "write_failed");
  return reply(503);
}
