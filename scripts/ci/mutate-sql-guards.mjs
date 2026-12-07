#!/usr/bin/env node
/**
 * G9 MUTATION TESTING FOR THE SQL LAYER
 *
 * WHY THIS EXISTS
 *
 * 46 SQL suites report 641 passing assertions. That number says the suites
 * ran; it does not say they can detect anything. A suite that asserts a
 * tautology passes just as loudly as one that guards a real invariant. The
 * only way to tell them apart is to reintroduce a defect on purpose and watch
 * whether the suite notices.
 *
 * WHERE IT RUNS
 *
 * Against a THROWAWAY LOCAL CLUSTER built from scratch by
 * scripts/ci/local-pg.sh. It reads no credentials, resolves no production
 * host, and takes its connection string from G9_DB_URL, which must be a local
 * unix-socket URL. It refuses to start otherwise. Mutation testing against
 * production is forbidden outright and the refusal below is the enforcement,
 * not a comment.
 *
 * HOW A MUTANT IS APPLIED AND UNDONE
 *
 * Not by editing migration files. The deployed object IS the artifact under
 * test, so each mutant:
 *   1. captures the object's real definition from the system catalog
 *      (pg_get_functiondef / pg_get_triggerdef / pg_get_constraintdef),
 *   2. applies the mutated definition,
 *   3. runs ONLY the suite that claims to cover the behaviour,
 *   4. restores by replaying the captured definition verbatim, in a finally,
 *   5. re-reads the catalog and requires byte equality with the capture.
 *
 * Step 5 is the point. Restoration is proven from the catalog rather than
 * asserted, so a mutant that failed to clean up is reported as RESTORE-FAILED
 * instead of quietly poisoning every mutant after it.
 *
 * ANCHORS MUST MATCH EXACTLY
 *
 * A find string that no longer matches is reported NOT-APPLIED, never skipped
 * and never counted as a kill. A mutant that was never applied proves nothing
 * about the guard it was aimed at, and silently treating it as a pass is the
 * single easiest way to build a harness that always reports success.
 *
 * CONTROLS ARE NOT CEREMONY
 *
 * A harness that reports KILLED for every input is worthless and is the easy
 * one to write by accident: any bug that breaks suite execution reads as a
 * kill. So two semantically NEUTRAL edits are applied and REQUIRED to SURVIVE.
 * If a control is reported killed, the harness is measuring something other
 * than what it claims and every KILLED verdict in the run is void.
 *
 * KNOWN DUPLICATION
 *
 * parseVerdict/isPass are copied from scripts/ci/run-sql-suites.mjs rather
 * than imported, because that module calls main() at load and importing it
 * would run all 46 suites. The regex is identical. If the runner's contract
 * changes, this copy must change with it.
 *
 * Run:   G9_DB_URL=... node scripts/ci/mutate-sql-guards.mjs
 * Check: G9_DB_URL=... node scripts/ci/mutate-sql-guards.mjs --self-test
 */

import { spawnSync } from "node:child_process";

const PSQL = process.env.G9_PSQL || "/usr/lib/postgresql/16/bin/psql";
const DB = process.env.G9_DB_URL;

if (!DB) {
  console.error("G9_DB_URL is required (local cluster only).");
  process.exit(2);
}

/**
 * Refuse anything that is not a local unix socket.
 *
 * Production is reached over TCP with a hostname. A local cluster from
 * local-pg.sh is reached over a unix socket path. Requiring host= to be an
 * absolute path makes "point this at production" fail closed rather than
 * depend on me reading the variable carefully.
 */
function assertLocalOnly(url) {
  const socket = /[?&]host=(\/[^&]*)/.exec(url);
  const looksRemote =
    /@[^/]+[:/]|supabase\.(co|com)|amazonaws|\.fly\.dev/i.test(url);
  if (!socket || looksRemote) {
    console.error(
      "refusing to run: G9_DB_URL must be a local unix-socket connection.\n" +
        "Mutation testing may never run against a hosted database.\n" +
        "Expected a url carrying host=/an/absolute/socket/path.",
    );
    process.exit(2);
  }
}
assertLocalOnly(DB);

const q = (sql) => {
  const r = spawnSync(PSQL, [DB, "-v", "ON_ERROR_STOP=1", "-tAc", sql], {
    encoding: "utf8",
  });
  if (r.status !== 0)
    throw new Error(`query failed: ${(r.stderr || "").trim()}`);
  return r.stdout.replace(/\n$/, "");
};

const exec = (sql) => {
  const r = spawnSync(PSQL, [DB, "-v", "ON_ERROR_STOP=1", "-q", "-f", "-"], {
    encoding: "utf8",
    input: sql,
  });
  if (r.status !== 0)
    throw new Error(`exec failed: ${(r.stderr || "").trim()}`);
};

/** Copied from run-sql-suites.mjs. See KNOWN DUPLICATION above. */
function parseVerdict(output) {
  const m = /(?:^|\s)(?:[A-Z0-9_]*RESULT)\s+pass=(\d+)\s+fail=(\d+)/.exec(
    output,
  );
  if (!m) return null;
  return { pass: Number(m[1]), fail: Number(m[2]) };
}
const isPass = (v) => v !== null && v.fail === 0 && v.pass > 0;

/**
 * Run one suite. A suite ends with RAISE EXCEPTION to roll its fixtures back,
 * so psql's exit status says nothing; the verdict line is the only signal.
 */
function runSuite(file) {
  const r = spawnSync(
    PSQL,
    [DB, "-v", "ON_ERROR_STOP=0", "-f", `supabase/tests/${file}`],
    {
      encoding: "utf8",
    },
  );
  const out = `${r.stdout ?? ""}\n${r.stderr ?? ""}`;
  const verdict = parseVerdict(out);
  return { green: isPass(verdict), verdict, out };
}

const fnDef = (name) =>
  q(
    `select pg_get_functiondef(p.oid) from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = '${name}'`,
  );

const FN_RATING = "refresh_service_review_rating";
const FN_ACCOUNT = "set_service_provider_account_status";
const FN_MPESA = "mpesa_inbox_before_write";
const FN_SETTLE = "settle_booking_payment";
const FN_STATE = "enforce_booking_state_machine";

const S_RATING = "provider_rating_maintenance_test.sql";
const S_ACCOUNT = "provider_admin_account_controls_test.sql";
const S_MPESA = "mpesa_inbox_test.sql";
const S_RECON = "admin_payment_reconciliation_test.sql";
const S_MOD = "service_review_moderation_test.sql";
const S_DISPUTE = "admin_dispute_workflow_test.sql";

/**
 * The eight mutant classes G9 names, each bound to a real object, plus five
 * aimed at the provider-rating logic this task changed.
 *
 * `cls` records which required class the mutant discharges, so the report can
 * be checked for coverage rather than counted.
 */
export const MUTANTS = [
  {
    id: "M01",
    cls: "invert an authorization condition",
    desc: "admin checks accept any NON-admin role instead of admin",
    kind: "fn",
    fn: FN_ACCOUNT,
    find: "AND role = 'admin' AND is_active IS TRUE",
    replace: "AND role <> 'admin' AND is_active IS TRUE",
    all: true,
    suite: S_ACCOUNT,
  },
  {
    id: "M02",
    cls: "shift a comparison boundary",
    desc: "reason length limit moves from 500 to 501",
    kind: "fn",
    fn: FN_ACCOUNT,
    find: "length(decision_reason) > 500",
    replace: "length(decision_reason) > 501",
    suite: S_ACCOUNT,
  },
  {
    id: "M03",
    cls: "alter a transaction-state condition",
    desc: "optimistic-concurrency stamp check dropped, so a stale form applies",
    kind: "fn",
    fn: FN_ACCOUNT,
    find: "\n    OR previous_status_changed_at IS DISTINCT FROM p_expected_status_changed_at THEN",
    replace: " THEN",
    suite: S_ACCOUNT,
  },
  {
    id: "M04",
    cls: "remove a critical validation",
    desc: "inbox no longer checks the matched lease belongs to the landlord",
    kind: "fn",
    fn: FN_MPESA,
    find:
      "    IF NOT v_ok THEN\n" +
      "      RAISE EXCEPTION 'that lease is not yours' USING ERRCODE = '28000';\n" +
      "    END IF;",
    replace: "    IF false THEN RAISE EXCEPTION 'unreachable'; END IF;",
    suite: S_MPESA,
  },
  {
    id: "M05",
    cls: "simulate a missing or malformed provider response",
    desc: "M-Pesa transaction code stored raw, as a sloppy gateway sends it",
    kind: "fn",
    fn: FN_MPESA,
    find: "NEW.trans_id    := upper(btrim(NEW.trans_id));",
    replace: "NEW.trans_id    := NEW.trans_id;",
    suite: S_MPESA,
  },
  {
    id: "M06",
    cls: "disable the idempotency check",
    desc: "duplicate settlement no longer recorded as a conflict, so it credits twice",
    kind: "fn",
    fn: FN_SETTLE,
    find: "v_conflict := 'duplicate_settlement';",
    replace: "v_conflict := NULL;",
    all: true,
    suite: S_RECON,
  },
  {
    id: "M07",
    cls: "drop a required constraint",
    desc: "reviews_flag_status_is_private removed, so is_flagged can be written directly",
    kind: "sql",
    capture: () =>
      q(
        `select pg_get_constraintdef(oid) from pg_constraint
         where conname = 'reviews_flag_status_is_private'
           and conrelid = 'public.reviews'::regclass`,
      ),
    apply: () =>
      "ALTER TABLE public.reviews DROP CONSTRAINT reviews_flag_status_is_private;",
    restore: (def) =>
      `ALTER TABLE public.reviews ADD CONSTRAINT reviews_flag_status_is_private ${def};`,
    suite: S_MOD,
  },
  {
    id: "M08",
    cls: "reorder two state transitions",
    desc: "transition lookup reads the table backwards, reversing every legal move",
    kind: "fn",
    fn: FN_STATE,
    find: "WHERE from_status = OLD.status AND to_status = NEW.status;",
    replace: "WHERE from_status = NEW.status AND to_status = OLD.status;",
    suite: S_DISPUTE,
  },

  // The provider-rating logic this task changed.
  {
    id: "M09",
    cls: "remove a critical validation (rating visibility)",
    desc: "hidden-review filter reverts to IS NOT TRUE, so NULL counts as visible",
    kind: "fn",
    fn: FN_RATING,
    find: "review.is_hidden IS FALSE",
    replace: "review.is_hidden IS NOT TRUE",
    suite: S_RATING,
  },
  {
    id: "M10",
    cls: "shift a comparison boundary (rating precision)",
    desc: "average rounded to whole stars instead of 2 decimals",
    kind: "fn",
    fn: FN_RATING,
    find: "round(avg(review.rating::text::numeric), 2)",
    replace: "round(avg(review.rating::text::numeric), 0)",
    suite: S_RATING,
  },
  {
    id: "M11",
    cls: "remove a critical validation (rating on delete)",
    desc: "rating trigger stops firing on DELETE, so removed reviews keep counting",
    kind: "sql",
    capture: () =>
      q(
        `select pg_get_triggerdef(t.oid) from pg_trigger t
         join pg_class c on c.oid = t.tgrelid
         where c.relname = 'reviews' and t.tgname = 'refresh_service_review_rating'`,
      ),
    apply: () =>
      "DROP TRIGGER refresh_service_review_rating ON public.reviews;\n" +
      "CREATE TRIGGER refresh_service_review_rating AFTER INSERT OR UPDATE OF rating, is_hidden " +
      "ON public.reviews FOR EACH ROW EXECUTE FUNCTION refresh_service_review_rating();",
    restore: (def) =>
      `DROP TRIGGER refresh_service_review_rating ON public.reviews;\n${def};`,
    suite: S_RATING,
  },
  {
    id: "M12",
    cls: "reorder two state transitions (duplicate writer)",
    desc: "the superseded second rating writer comes back alongside the first",
    kind: "sql",
    capture: () =>
      q(
        `select count(*)::text from pg_trigger t join pg_class c on c.oid = t.tgrelid
         where c.relname = 'reviews' and not t.tgisinternal`,
      ),
    apply: () => `
CREATE OR REPLACE FUNCTION public.fn_reviews_sync_provider_rating()
RETURNS trigger LANGUAGE plpgsql SET search_path TO '' AS $mut$
BEGIN
  UPDATE public.service_providers sp SET (average_rating, total_reviews) = (
    SELECT round(avg(r.rating::text::numeric), 2), count(*)::integer
    FROM public.reviews r
    WHERE r.provider_id = sp.id AND r.is_hidden IS NOT TRUE)
  WHERE sp.id = COALESCE(NEW.provider_id, OLD.provider_id);
  RETURN NULL;
END $mut$;
CREATE TRIGGER reviews_sync_provider_rating AFTER INSERT OR UPDATE OR DELETE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION public.fn_reviews_sync_provider_rating();`,
    restore: () =>
      "DROP TRIGGER IF EXISTS reviews_sync_provider_rating ON public.reviews;\n" +
      "DROP FUNCTION IF EXISTS public.fn_reviews_sync_provider_rating() CASCADE;",
    suite: S_RATING,
  },
  {
    id: "M13",
    cls: "alter a transaction-state condition (rating row lock)",
    desc: "row lock dropped from the rating recalculation",
    kind: "fn",
    fn: FN_RATING,
    find: " FOR NO KEY UPDATE",
    replace: "",
    suite: S_RATING,
  },
];

/** Neutral edits. These MUST survive or the harness is not measuring kills. */
export const CONTROLS = [
  {
    id: "C01",
    desc: "rename a local variable",
    kind: "fn",
    fn: FN_RATING,
    find: "target_provider_id",
    replace: "tpid",
    all: true,
    suite: S_RATING,
  },
  {
    id: "C02",
    desc: "reword a comment",
    kind: "fn",
    fn: FN_RATING,
    find: "-- Provider deletion cascades to its reviews.",
    replace: "-- A deleted provider takes its reviews with it.",
    suite: S_RATING,
  },
];

/**
 * Apply one mutant, run its suite, restore, and prove the restore.
 * Returns { verdict, note } where verdict is KILLED / SURVIVED /
 * NOT-APPLIED / RESTORE-FAILED.
 */
function withMutant(m) {
  if (m.kind === "fn") {
    const original = fnDef(m.fn);
    const occurrences = original.split(m.find).length - 1;
    if (occurrences === 0)
      return { verdict: "NOT-APPLIED", note: "anchor matched 0x" };
    if (!m.all && occurrences !== 1) {
      return { verdict: "NOT-APPLIED", note: `anchor matched ${occurrences}x` };
    }
    const mutated = m.all
      ? original.split(m.find).join(m.replace)
      : original.replace(m.find, m.replace);
    if (mutated === original)
      return { verdict: "NOT-APPLIED", note: "edit changed nothing" };

    let result;
    try {
      exec(mutated);
      result = runSuite(m.suite);
    } finally {
      try {
        exec(original);
      } catch (e) {
        return {
          verdict: "RESTORE-FAILED",
          note: String(e.message).slice(0, 120),
        };
      }
    }
    if (fnDef(m.fn) !== original) {
      return {
        verdict: "RESTORE-FAILED",
        note: "catalog definition differs after restore",
      };
    }
    return {
      verdict: result.green ? "SURVIVED" : "KILLED",
      note: killNote(result),
      occurrences,
    };
  }

  // kind === "sql"
  const captured = m.capture();
  let result;
  try {
    exec(m.apply(captured));
    result = runSuite(m.suite);
  } finally {
    try {
      exec(m.restore(captured));
    } catch (e) {
      return {
        verdict: "RESTORE-FAILED",
        note: String(e.message).slice(0, 120),
      };
    }
  }
  if (m.capture() !== captured) {
    return {
      verdict: "RESTORE-FAILED",
      note: "catalog state differs after restore",
    };
  }
  return {
    verdict: result.green ? "SURVIVED" : "KILLED",
    note: killNote(result),
  };
}

/** What actually noticed: a failing assertion, or the suite dying outright. */
function killNote(result) {
  if (result.green)
    return `suite still green (${result.verdict.pass} assertions)`;
  if (result.verdict === null) return "suite died before reporting a verdict";
  const firstFail = result.out
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.includes("FAIL"));
  return `${result.verdict.fail} failing assertion(s)${firstFail ? `: ${firstFail.slice(0, 90)}` : ""}`;
}

function baseline() {
  const seen = [...new Set([...MUTANTS, ...CONTROLS].map((m) => m.suite))];
  console.log(
    "baseline: every targeted suite must be green before any mutant\n",
  );
  let bad = 0;
  for (const s of seen) {
    const r = runSuite(s);
    console.log(
      `  ${r.green ? "PASS" : "FAIL"}  ${s.padEnd(44)} ${killNote(r)}`,
    );
    if (!r.green) bad++;
  }
  if (bad) {
    console.error(
      "\nSTOP: a targeted suite is not green before mutation. Kills measured against a\n" +
        "red baseline are meaningless, because the failure is already there.",
    );
    process.exit(1);
  }
  console.log("");
  return seen;
}

function main() {
  const selfTestOnly = process.argv.includes("--self-test");
  baseline();

  console.log("controls: neutral edits, which MUST survive\n");
  let controlsBad = 0;
  for (const c of CONTROLS) {
    const { verdict, note } = withMutant(c);
    console.log(`  ${c.id} ${verdict.padEnd(14)} ${c.desc}  [${note}]`);
    if (verdict !== "SURVIVED") controlsBad++;
  }
  if (controlsBad) {
    console.error(
      "\nVOID: a neutral edit was not reported SURVIVED. The harness is measuring\n" +
        "something other than the guard, so its KILLED verdicts prove nothing.",
    );
    process.exit(1);
  }
  console.log("\ncontrols passed: the harness can report SURVIVED.\n");
  if (selfTestOnly) return;

  const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(
    7,
  );
  const selected = only
    ? MUTANTS.filter((m) => only.split(",").includes(m.id))
    : MUTANTS;
  if (only && selected.length === 0) {
    console.error(`no mutant matched --only=${only}`);
    process.exit(2);
  }

  const rows = [];
  for (const m of selected) {
    const { verdict, note } = withMutant(m);
    rows.push({ ...m, verdict, note });
    console.log(`  ${m.id} ${verdict.padEnd(14)} ${m.desc}`);
  }

  console.log(
    "\n| mutant | class | suite expected to kill it | result | verdict |",
  );
  console.log("| --- | --- | --- | --- | --- |");
  for (const r of rows) {
    console.log(
      `| ${r.id} ${r.desc} | ${r.cls} | ${r.suite} | ${r.note} | **${r.verdict}** |`,
    );
  }

  const killed = rows.filter((r) => r.verdict === "KILLED");
  const survived = rows.filter((r) => r.verdict === "SURVIVED");
  const broken = rows.filter(
    (r) => r.verdict !== "KILLED" && r.verdict !== "SURVIVED",
  );
  console.log(
    `\nMUTANTS applied=${killed.length + survived.length} killed=${killed.length} ` +
      `survived=${survived.length} not-applied-or-restore-failed=${broken.length}`,
  );
  const classes = [...new Set(rows.map((r) => r.cls))];
  console.log(`CLASSES covered=${classes.length}`);

  if (broken.length) {
    console.error(
      "\nFAIL: these mutants never ran as intended, so they prove nothing:\n" +
        broken.map((r) => `  ${r.id} ${r.verdict} ${r.note}`).join("\n"),
    );
  }
  if (survived.length) {
    console.error(
      "\nSURVIVORS: each is an equivalent mutant or an uncovered defect path and must\n" +
        "be classified with reasoning:\n" +
        survived
          .map((r) => `  ${r.id} ${r.desc} (expected ${r.suite})`)
          .join("\n"),
    );
  }
  process.exit(broken.length ? 1 : 0);
}

main();
