import "server-only";

import { z } from "zod";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getRentEtimsConnector,
  isRentEtimsWorkerEnabled,
} from "./rent-etims-provider";

const leaseIdSchema = z
  .string()
  .uuid()
  .refine((id) => id !== "00000000-0000-0000-0000-000000000000");

const leaseEvidence = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.literal("eligible"),
    credit_notes_eligible: z.boolean(),
  }),
  z.object({
    outcome: z.literal("not_enrolled"),
    credit_notes_eligible: z.literal(false),
  }),
  z.object({
    outcome: z.literal("ineligible"),
    credit_notes_eligible: z.literal(false),
  }),
]);

async function inspectLease(leaseId: string) {
  if (!leaseIdSchema.safeParse(leaseId).success)
    return { outcome: "invalid_scope", credit_notes_eligible: false } as const;

  try {
    const result = await createAdminClient()
      .rpc("inspect_rent_etims_pilot_lease", { p_lease_id: leaseId })
      .abortSignal(AbortSignal.timeout(5_000));
    if (!result.error) {
      const parsed = leaseEvidence.safeParse(result.data);
      if (parsed.success) return parsed.data;
    }
  } catch {
    // The report contains only the failed check, never provider or DB diagnostics.
  }
  return { outcome: "unavailable", credit_notes_eligible: false } as const;
}

/** Inspect only local app configuration and one named lease with a read-only RPC. */
export async function inspectRentEtimsPilot(leaseId: string) {
  return {
    invoices_enabled: isRentEtimsWorkerEnabled("invoices"),
    credit_notes_enabled: isRentEtimsWorkerEnabled("credit_notes"),
    connector_configured: getRentEtimsConnector() !== null,
    lease: await inspectLease(leaseId),
    external_verification: "not_checked",
  } as const;
}
