import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const usage =
  "node scripts/landlord-pilot-preflight.mjs --site <origin> --workflow <deposit_refund|rent_etims_invoice|rent_etims_credit_note> --subject <uuid>";
const checkNames = {
  deposit_refund: [
    "application_opt_in",
    "dispatch_account",
    "monitoring_account",
    "approved_funding_source",
  ],
  rent_etims_invoice: [
    "application_opt_in",
    "connector_configuration",
    "lease_enrollment",
  ],
  rent_etims_credit_note: [
    "application_opt_in",
    "connector_configuration",
    "lease_enrollment",
    "credit_note_scope",
  ],
};
const notChecked = [
  "github_scheduler",
  "provider_credentials",
  "provider_execution",
];
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function endpoint(site) {
  try {
    const origin = new URL(site);
    const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(
      origin.hostname,
    );
    if (
      (origin.protocol !== "https:" &&
        !(origin.protocol === "http:" && loopback)) ||
      origin.username ||
      origin.password ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash
    )
      return null;
    return new URL("/api/cron/landlord-pilot-preflight", origin);
  } catch {
    return null;
  }
}

function parseReport(data, workflow) {
  if (
    !data ||
    data.workflow !== workflow ||
    !data.checks ||
    typeof data.checks !== "object"
  )
    return null;
  const names = checkNames[workflow];
  if (
    Object.keys(data.checks).length !== names.length ||
    !names.every((name) =>
      ["pass", "fail", "unknown"].includes(data.checks[name]),
    ) ||
    !Array.isArray(data.not_checked) ||
    data.not_checked.length !== notChecked.length ||
    !notChecked.every((name) => data.not_checked.includes(name))
  )
    return null;
  const checks = Object.fromEntries(
    names.map((name) => [name, data.checks[name]]),
  );
  const status = Object.values(checks).every((value) => value === "pass")
    ? "configuration_ready"
    : "configuration_blocked";
  return data.status === status
    ? { workflow, status, checks, not_checked: notChecked }
    : null;
}

export async function runPilotPreflight({
  argv,
  env = process.env,
  fetcher = fetch,
  stdout = process.stdout,
  stderr = process.stderr,
}) {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        site: { type: "string" },
        workflow: { type: "string" },
        subject: { type: "string" },
        help: { type: "boolean" },
      },
    }));
  } catch {
    stderr.write(`Invalid arguments.\n${usage}\n`);
    return 2;
  }
  if (values.help) {
    stdout.write(`${usage}\n`);
    return 0;
  }
  const { site, workflow, subject } = values;
  const url = endpoint(site);
  if (
    !url ||
    !Object.hasOwn(checkNames, workflow) ||
    !subject ||
    !uuid.test(subject) ||
    subject === "00000000-0000-0000-0000-000000000000"
  ) {
    stderr.write(
      `Use a bare HTTPS origin (or a local loopback origin), a supported workflow and a nonzero UUID.\n${usage}\n`,
    );
    return 2;
  }
  const secret = env.CRON_SECRET;
  if (!secret) {
    stderr.write("CRON_SECRET must be supplied through the environment.\n");
    return 2;
  }

  try {
    const response = await fetcher(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        workflow,
        [workflow === "deposit_refund" ? "merchantId" : "leaseId"]: subject,
      }),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
    if (!response.ok) {
      stderr.write(
        response.status === 401
          ? "The preflight endpoint rejected the credentials.\n"
          : "The preflight endpoint could not complete the request.\n",
      );
      return 2;
    }
    const result = parseReport(await response.json(), workflow);
    if (!result) {
      stderr.write("The preflight endpoint returned an unexpected report.\n");
      return 2;
    }
    stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    return result.status === "configuration_ready" ? 0 : 1;
  } catch {
    stderr.write("Could not reach the preflight endpoint.\n");
    return 2;
  }
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  process.exitCode = await runPilotPreflight({ argv: process.argv.slice(2) });
}
