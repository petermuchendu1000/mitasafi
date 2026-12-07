import "server-only";

import { z } from "zod";
import {
  demandMarkets,
  demandOutcomes,
  isDemandBucket,
} from "@/lib/analytics/demand";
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
    market: z.enum(demandMarkets),
    area: z.string().max(24),
    category: z.string().max(26),
    budget: z.string().max(20),
    outcome: z.enum(demandOutcomes),
  })
  .strict()
  .refine(
    ({ market, area, category, budget }) =>
      isDemandBucket(market, "area", area) &&
      isDemandBucket(market, "category", category) &&
      isDemandBucket(market, "budget", budget),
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
    logMeasurementFailure("demand", "throttled");
    return reply(429);
  }

  const observation = observationSchema.safeParse(
    await readMeasurementPayload(request.body, 160),
  );
  if (!observation.success) return reply(400);
  const { market, area, category, budget, outcome } = observation.data;

  try {
    const { error } = await createAdminClient()
      .rpc("record_marketplace_demand", {
        p_market: market,
        p_area: area,
        p_category: category,
        p_budget: budget,
        p_outcome: outcome,
      })
      .abortSignal(AbortSignal.timeout(2_000));
    if (!error) return reply(204);
  } catch {
    // Only the fixed failure state is logged.
  }
  logMeasurementFailure("demand", "write_failed");
  return reply(503);
}
