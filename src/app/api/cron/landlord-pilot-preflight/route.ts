import { z } from "zod";
import { inspectDepositRefundPilot } from "@/lib/payments/deposit-refund-pilot";
import { readPalplussWireBody as readBoundedBody } from "@/lib/payments/palpluss-wire";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { inspectRentEtimsPilot } from "@/lib/tax/rent-etims-pilot";

export const runtime = "nodejs";
export const maxDuration = 15;

const subject = z
  .string()
  .uuid()
  .transform((id) => id.toLowerCase())
  .refine((id) => id !== "00000000-0000-0000-0000-000000000000");
const input = z.discriminatedUnion("workflow", [
  z
    .object({ workflow: z.literal("deposit_refund"), merchantId: subject })
    .strict(),
  z
    .object({ workflow: z.literal("rent_etims_invoice"), leaseId: subject })
    .strict(),
  z
    .object({ workflow: z.literal("rent_etims_credit_note"), leaseId: subject })
    .strict(),
]);

function reply(body: object, status = 200) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

function check(passes: boolean) {
  return passes ? "pass" : "fail";
}

function eligibility(outcome: string) {
  return outcome === "unavailable" ? "unknown" : check(outcome === "eligible");
}

export async function POST(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized) {
    return reply({ error: "unauthorized" }, 401);
  }
  if (
    request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !==
    "application/json"
  ) {
    return reply({ error: "invalid_request" }, 400);
  }

  const body = await readBoundedBody(request.body, 1024);
  if (!body) return reply({ error: "invalid_request" }, 400);
  let data: unknown;
  try {
    data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body));
  } catch {
    return reply({ error: "invalid_request" }, 400);
  }
  const parsed = input.safeParse(data);
  if (!parsed.success) return reply({ error: "invalid_request" }, 400);

  try {
    const scope = parsed.data;
    let checks: Record<string, "pass" | "fail" | "unknown">;
    if (scope.workflow === "deposit_refund") {
      const refund = await inspectDepositRefundPilot(scope.merchantId);
      checks = {
        application_opt_in: check(refund.dispatch_enabled),
        dispatch_account: check(refund.dispatch_account_configured),
        monitoring_account: check(refund.monitor_account_configured),
        approved_funding_source: eligibility(refund.source.outcome),
      };
    } else {
      const etims = await inspectRentEtimsPilot(scope.leaseId);
      const creditNote = scope.workflow === "rent_etims_credit_note";
      checks = {
        application_opt_in: check(
          creditNote ? etims.credit_notes_enabled : etims.invoices_enabled,
        ),
        connector_configuration: check(etims.connector_configured),
        lease_enrollment: eligibility(etims.lease.outcome),
        ...(creditNote && {
          credit_note_scope:
            etims.lease.outcome === "unavailable"
              ? "unknown"
              : check(etims.lease.credit_notes_eligible),
        }),
      };
    }
    return reply({
      workflow: scope.workflow,
      status: Object.values(checks).every((result) => result === "pass")
        ? "configuration_ready"
        : "configuration_blocked",
      checks,
      not_checked: [
        "github_scheduler",
        "provider_credentials",
        "provider_execution",
      ],
    });
  } catch {
    return reply({ error: "preflight_unavailable" }, 503);
  }
}
