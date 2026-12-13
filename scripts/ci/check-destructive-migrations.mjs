#!/usr/bin/env node
/**
 * Fail CI when a migration contains a mass-destructive statement.
 *
 * WHY THIS EXISTS
 *
 * 00000000000000_reset_database.sql sat in supabase/migrations for the whole
 * life of the project. It looped pg_tables, pg_views, pg_type and pg_proc and
 * EXECUTEd a DROP ... CASCADE for every row, then dropped the trigger on
 * auth.users. Its own header said "Run this in Supabase Dashboard -> SQL
 * Editor": it was a hand-run teardown script that someone committed into the
 * migrations directory, where the tooling cannot tell the difference.
 *
 * It was absent from the production ledger and its version sorted lowest in the
 * tree, so `supabase db push` would have applied it FIRST and destroyed
 * production before running anything else. Nothing prevented that. The file was
 * deleted in 729d311; this script is what stops the next one.
 *
 * WHY THIS GUARD HAS NO SKIP LIST
 *
 * Three places skipped that file by name -- local-pg.sh, the idempotency
 * checker, and the apply step in ci.yml -- and it was still a live hazard,
 * because `supabase db push` does not read any of them. A file is dangerous
 * because it is IN the directory, not because a CI step chose to run it. So
 * this guard deliberately scans every .sql in supabase/migrations, including
 * _skip_ and _test_ prefixes. Reusing isSkipped() here would reproduce the
 * exact blind spot that let the reset script survive.
 *
 * WHY TWO PASSES OVER EACH FILE
 *
 * The reset script's destruction lived inside a string literal:
 *
 *     EXECUTE 'DROP TABLE IF EXISTS public.' || quote_ident(r.tablename) || ' CASCADE'
 *
 * Strip string literals and the real hazard becomes invisible. Keep them and
 * every RAISE EXCEPTION 'do not drop the table' trips the check. Neither
 * single-pass choice works, so:
 *
 *   LITERAL pass  comments and string literals removed. Finds statements the
 *                 file executes directly (DROP SCHEMA, TRUNCATE, ...).
 *   DYNAMIC pass  comments removed, string literals KEPT. Finds destruction
 *                 assembled at run time (EXECUTE '...DROP...', catalog loops).
 *
 * Comments are removed in both, because the tree legitimately contains
 * commented-out destructive lines -- 20260318000000_revoke_wallet_column_writes.sql
 * documents the grant it revokes by quoting it -- and a guard that fires on a
 * comment is a guard that gets switched off.
 *
 * WHY AN ALLOWLIST THAT FAILS BOTH WAYS
 *
 * Copied from check-migration-idempotency.mjs, for the reason given there: a
 * step that is red on every run gets switched off. Four historical migrations
 * legitimately DROP TABLE IF EXISTS a named table before recreating it, and
 * three DROP COLUMN. Those are listed. The guard fails on MOVEMENT:
 *
 *   a finding NOT in the allowlist          -> fail (the regression)
 *   an allowlist entry with no finding      -> fail (stale, so stops being evidence)
 *
 * Entries are "<ruleId> <filename>", not bare filenames, so excusing a file for
 * one rule does not stop the other rules checking it.
 *
 * WHAT THIS GUARD IS NOT
 *
 * It is a tripwire against the careless and the committed, not a sandbox
 * against an adversary. Static text analysis cannot close string
 * concatenation, and it is worth being plain about that rather than implying
 * more coverage than there is:
 *
 *     DO $$ BEGIN EXECUTE 'DR' || 'OP TABLE public.bookings CASCADE'; END $$;
 *
 * passes, and so does any format('%s', v_verb) indirection that assembles the
 * verb from data. This was tested, not assumed. Chasing it with cleverer
 * regexes is a losing game that costs false positives and buys nothing, since
 * the next split is always available. A rule to flag EXECUTE with ||
 * concatenation was tried and REJECTED: the tree's one such site
 * (20260312000000_rls_complete_coverage.sql:96) is legitimate -- the
 * concatenation builds a policy NAME, not a verb -- and flagging a clean file
 * to chase an evasion this approach cannot reliably catch is how a check earns
 * its way into being switched off.
 *
 * What it does cover is the shape of the accident that nearly happened here,
 * and the shapes next to it. For an adversary with commit access, code review
 * is the control; this is not.
 *
 * Run:   node scripts/ci/check-destructive-migrations.mjs
 * Check: node scripts/ci/check-destructive-migrations.mjs --self-test
 */

import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = "supabase/migrations";
const ALLOWLIST_FILE = "supabase/ci/destructive-migrations-allowlist.txt";

/**
 * The lowest version a real migration may carry. Every version in the tree is
 * between 20251231000002 and 20261209000000, so this is not a guess. The reset
 * script's 00000000000000 fails it, which makes this an independent trip-wire
 * for the same incident: it catches the ORDERING hazard even if the file's
 * contents were rewritten to look harmless.
 */
const MIN_VERSION = 20250000000000;

// ---------------------------------------------------------------------------
// Text normalisation
// ---------------------------------------------------------------------------

/**
 * Blank out SQL comments, and optionally single-quoted string literals,
 * replacing each removed character with a space so every line and column number
 * still refers to the original file.
 *
 * Dollar-quoted bodies ($$...$$, $tag$...$tag$) are always KEPT: a DO block
 * executes the moment the migration runs, and a function body executes later.
 * Only the delimiters are structural.
 */
export function strip(
  sql,
  { strings = true, anomalies = null, inDollarBody = false } = {},
) {
  const blank = (s) => s.replace(/[^\n]/g, " ");
  const note = (what) => {
    if (anomalies && !anomalies.includes(what)) anomalies.push(what);
  };
  let out = "";
  let i = 0;
  while (i < sql.length) {
    const two = sql.slice(i, i + 2);

    if (two === "--") {
      const nl = sql.indexOf("\n", i);
      const seg = nl === -1 ? sql.slice(i) : sql.slice(i, nl);
      out += blank(seg);
      i += seg.length;
      continue;
    }

    if (two === "/*") {
      // Postgres block comments nest.
      let depth = 0;
      let j = i;
      while (j < sql.length) {
        if (sql.slice(j, j + 2) === "/*") {
          depth++;
          j += 2;
        } else if (sql.slice(j, j + 2) === "*/") {
          depth--;
          j += 2;
          if (depth === 0) break;
        } else {
          j++;
        }
      }
      if (depth !== 0) note("unterminated block comment");
      out += blank(sql.slice(i, j));
      i = j;
      continue;
    }

    // A dollar quote opens a body we keep verbatim, so that a DROP inside a DO
    // block is still visible. The closing tag must match the opening one.
    const open = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
    if (open) {
      const tag = open[0];
      const end = sql.indexOf(tag, i + tag.length);
      if (end === -1) note("unterminated dollar quote");
      const body = end === -1 ? sql.slice(i) : sql.slice(i, end + tag.length);
      // Recurse so comments inside the body are still removed, and so the
      // caller's choice about string literals applies INSIDE the body too. That
      // propagation is the whole two-pass design: on the dynamic pass the body's
      // EXECUTE 'DROP ...' stays visible, and on the literal pass a
      // RAISE EXCEPTION 'do not DROP TABLE' is blanked instead of firing.
      out +=
        tag +
        strip(
          body.slice(tag.length, body.length - (end === -1 ? 0 : tag.length)),
          { strings, anomalies, inDollarBody: true },
        );
      if (end !== -1) out += tag;
      i += body.length;
      continue;
    }

    if (sql[i] === "'") {
      // In an E'' escape string a backslash escapes the next character, so
      // E'\'' is ONE literal containing a quote. Without this the scanner ends
      // the literal at that quote, desynchronises, and then treats the rest of
      // the file as one unterminated literal -- which it blanks. That is how a
      // DROP SCHEMA after an E-string became invisible. Verified before the fix:
      //   SELECT E'\'';  DROP SCHEMA public CASCADE;   ->  no findings
      const escaped =
        /[Ee]$/.test(sql.slice(0, i)) && !/[A-Za-z0-9_]/.test(sql[i - 2] ?? "");
      let j = i + 1;
      let closed = false;
      while (j < sql.length) {
        if (escaped && sql[j] === "\\") {
          j += 2;
          continue;
        }
        if (sql[j] === "'" && sql[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (sql[j] === "'") {
          j++;
          closed = true;
          break;
        }
        j++;
      }
      // Only at top level. A dollar-quoted body is itself a literal, so an
      // apostrophe in it is usually prose, not a delimiter:
      //   COMMENT ON TABLE public.bookings IS $$it's a booking$$;
      // is legal SQL that this rule reported as unparseable. The hazard the
      // rule exists for -- an unterminated literal swallowing the rest of the
      // FILE -- can only happen at depth 0, so that is where it is reported.
      if (!closed && !inDollarBody) note("unterminated string literal");
      const lit = sql.slice(i, j);
      out += strings ? blank(lit) : lit;
      i = j;
      continue;
    }

    out += sql[i];
    i++;
  }
  return out;
}

/** Split on top-level semicolons. Input must already be comment-stripped. */
export function statements(text) {
  return text
    .split(";")
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * statements(), plus the statements INSIDE PL/pgSQL bodies.
 *
 * Splitting on ";" alone is not enough. A trigger function body reads
 *
 *     CREATE OR REPLACE FUNCTION f() ... AS $$ BEGIN DELETE FROM public.payments; ...
 *
 * and the first ";"-delimited chunk starts with CREATE, so a rule anchored on
 * "^DELETE" never sees the unqualified DELETE sitting inside it. That is a real
 * miss and a serious one: redefining a hot trigger function arms destruction
 * that fires on the next ordinary write rather than at apply time, so CI going
 * green is itself the delivery mechanism.
 *
 * Also split on BEGIN and LOOP, which open a statement in PL/pgSQL and cannot
 * appear inside a WHERE clause. THEN, ELSE and END are deliberately NOT split
 * on: they occur inside CASE expressions, so splitting there would tear the
 * WHERE off a scoped UPDATE and report it as unqualified.
 */
export function subStatements(text) {
  // Dollar tags are split points too. A body without BEGIN --
  //   CREATE FUNCTION f() ... AS $$ TRUNCATE public.payments; $$
  // -- otherwise leaves the TRUNCATE in a chunk that starts with CREATE, which
  // is the same miss as before by a shorter route.
  return text
    .split(/;|\bBEGIN\b|\bLOOP\b|\$[A-Za-z_][A-Za-z0-9_]*\$|\$\$/i)
    .map((s) => s.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

// ---------------------------------------------------------------------------
// Rules
// ---------------------------------------------------------------------------

/**
 * pass: "literal"   run against text with strings removed
 *       "dynamic"   run against text with strings kept
 *       "statement" run per-statement against string-removed text
 *       "filename"  run against the basename only
 */
export const RULES = [
  {
    id: "catalog-loop-drop",
    pass: "dynamic",
    why: "drops every object the catalog lists, which is a whole-database teardown",
    // Sources include pg_policies, which was the biggest single omission: a loop
    // that drops every policy changes no data, breaks no query, and silently
    // makes every table readable by anon through PostgREST. It is quieter than
    // the reset script and worse, because disclosure cannot be undone by a
    // restore. 20260312000000_rls_complete_coverage.sql already contains that
    // exact loop, commented out as a rollback note, ready to be uncommented.
    test: (t) =>
      /\b(?:FOR|FOREACH)\b[\s\S]{0,600}?\b(?:pg_tables|pg_views|pg_class|pg_proc|pg_type|pg_matviews|pg_sequences|pg_policies|pg_publication_tables|pg_trigger|pg_indexes|pg_roles|pg_namespace|information_schema\.\w+|storage\.(?:buckets|objects)|auth\.users)\b[\s\S]{0,600}?\bLOOP\b[\s\S]{0,800}?\b(?:DROP|TRUNCATE|DELETE\s+FROM|DISABLE\s+ROW\s+LEVEL\s+SECURITY|NO\s+FORCE\s+ROW\s+LEVEL\s+SECURITY)\b/i.test(
        t,
      ),
  },
  {
    id: "dynamic-drop",
    pass: "dynamic",
    why: "assembles a DROP or TRUNCATE at run time, where a literal-text check cannot see it",
    test: (t) =>
      /\bEXECUTE\b[\s\S]{0,200}?['"]\s*(?:DROP\s+(?:TABLE|SCHEMA|DATABASE|VIEW|MATERIALIZED|TYPE|FUNCTION|EXTENSION|PUBLICATION|ROLE|USER|OWNED)|TRUNCATE)\b/i.test(
        t,
      ),
  },
  {
    id: "drop-schema",
    pass: "both",
    why: "removes a whole schema and everything in it",
    test: (t) => /\bDROP\s+SCHEMA\b/i.test(t),
  },
  {
    id: "drop-database",
    pass: "both",
    why: "removes the database",
    test: (t) => /\bDROP\s+DATABASE\b/i.test(t),
  },
  {
    id: "drop-owned",
    pass: "both",
    why: "DROP OWNED / REASSIGN OWNED removes or moves every object a role owns",
    test: (t) => /\b(?:DROP|REASSIGN)\s+OWNED\b/i.test(t),
  },
  {
    id: "drop-role",
    pass: "both",
    why: "dropping a role revokes every grant that depends on it; anon/authenticated/service_role are load-bearing on Supabase",
    test: (t) => /\bDROP\s+(?:ROLE|USER)\b/i.test(t),
  },
  {
    id: "truncate",
    pass: "statement",
    why: "empties a table outright, is not subject to RLS, and cannot be undone by a row-level restore",
    // Statement-level, so REVOKE ... TRUNCATE and GRANT ... TRUNCATE (privilege
    // names, not actions) do not match: those statements start with REVOKE/GRANT.
    test: (s) => /^TRUNCATE\b/i.test(s),
  },
  {
    id: "delete-no-where",
    pass: "statement",
    why: "deletes every row in the table",
    test: (s) => /^DELETE\s+FROM\s+[\w."]+/i.test(s) && !/\bWHERE\b/i.test(s),
  },
  {
    id: "update-no-where",
    pass: "statement",
    why: "rewrites every row in the table",
    test: (s) => /^UPDATE\s+[\w."]+\s+SET\b/i.test(s) && !/\bWHERE\b/i.test(s),
  },
  {
    id: "replication-role",
    pass: "both",
    why: "session_replication_role = replica disables triggers and foreign keys, which is how a destructive script avoids the constraints that would have stopped it",
    test: (t) => /\bsession_replication_role\b/i.test(t),
  },
  {
    id: "disable-rls",
    pass: "both",
    why: "turning row level security off exposes every row to anon; this leaks rather than deletes, which makes it quieter and no less serious",
    test: (t) => /\bDISABLE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(t),
  },
  {
    id: "grant-all-public-role",
    pass: "both",
    why: "GRANT ALL to anon or authenticated hands the client every privilege on the object, TRUNCATE included",
    test: (t) =>
      /\bGRANT\s+ALL\b[\s\S]{0,120}?\bTO\b[^;]{0,80}?\b(?:anon|authenticated|public)\b/i.test(
        t,
      ),
  },
  {
    id: "ledger-write",
    pass: "both",
    why: "a migration that edits supabase_migrations.schema_migrations rewrites the record of what has been applied, which is how a replay silently skips or repeats work",
    test: (t) => /\bsupabase_migrations\.schema_migrations\b/i.test(t),
  },
  {
    id: "auth-table-write",
    pass: "both",
    why: "deleting from auth.users or its companions destroys accounts and cascades across the app's own tables",
    test: (t) =>
      /\b(?:DELETE\s+FROM|TRUNCATE|DROP\s+TABLE)\s+(?:ONLY\s+)?"?auth"?\.\s*"?(?:users|identities|sessions|refresh_tokens|mfa_factors)"?/i.test(
        t,
      ),
  },
  {
    id: "drop-extension",
    pass: "both",
    why: "dropping an extension cascades to every column, index and default that uses its types or functions",
    test: (t) => /\bDROP\s+EXTENSION\b/i.test(t),
  },
  {
    id: "copy-from-program",
    pass: "both",
    why: "COPY ... FROM PROGRAM runs a shell command as the database user",
    test: (t) => /\bCOPY\b[\s\S]{0,160}?\bFROM\s+PROGRAM\b/i.test(t),
  },
  {
    id: "psql-meta-command",
    pass: "literal",
    why: "\\i, \\ir, \\copy and \\! pull in content or shell out, so the file no longer says what it does",
    test: (t) =>
      /^[ \t]*\\(?:i|ir|include|include_relative|copy|!)\b/im.test(t),
  },
  {
    id: "alter-system",
    pass: "both",
    why: "changes cluster-wide configuration from inside a migration",
    test: (t) => /\bALTER\s+SYSTEM\b/i.test(t),
  },
  {
    id: "drop-table",
    pass: "literal",
    why: "removes a table and its rows",
    test: (t) => /\bDROP\s+TABLE\b/i.test(t),
  },
  {
    id: "drop-column",
    pass: "literal",
    why: "removes a column and its data",
    test: (t) => /\bDROP\s+COLUMN\b/i.test(t),
  },
  {
    id: "rls-weakened",
    pass: "both",
    why:
      "NO FORCE ROW LEVEL SECURITY lets the table owner bypass its own policies again; " +
      "like DISABLE, this exposes rows rather than deleting them, which is quieter and harder to undo",
    test: (t) => /\bNO\s+FORCE\s+ROW\s+LEVEL\s+SECURITY\b/i.test(t),
  },
  {
    id: "bypass-rls-role",
    pass: "both",
    why:
      "a client-facing role with BYPASSRLS reads every row of every table regardless of policy; " +
      "on Supabase anon and authenticated are reachable from the internet through PostgREST",
    test: (t) =>
      /\b(?:ALTER|CREATE)\s+(?:ROLE|USER)\b[^;]{0,120}\b(?:BYPASSRLS|SUPERUSER|CREATEROLE|REPLICATION)\b/i.test(
        t,
      ) ||
      // Role MEMBERSHIP, which carries no ON clause. The earlier version named
      // only postgres/supabase_admin/service_role as the granted role, so
      // "GRANT authenticated TO anon" went straight through — and that hands
      // every signed-in user's reach to the anonymous internet client, which is
      // most of the damage for none of the suspicious words.
      /\bGRANT\s+(?:anon|authenticated|service_role|postgres|supabase_admin)\s+TO\s+(?:anon|authenticated|public)\b/i.test(
        t,
      ),
  },
  {
    id: "dynamic-dml",
    pass: "dynamic",
    why:
      "builds an unqualified DELETE or UPDATE at run time. dynamic-drop covers only DROP and " +
      "TRUNCATE, and the statement-level DML rules read string-blanked text, so this needed no " +
      "obfuscation at all to pass",
    test: (t) => {
      const m =
        /\bEXECUTE\b[\s\S]{0,200}?['"]\s*(?:DELETE\s+FROM|UPDATE)\b((?:(?!['"])[\s\S]){0,240})/i.exec(
          t,
        );
      return Boolean(m) && !/\bWHERE\b/i.test(m[1] ?? "");
    },
  },
  {
    id: "managed-schema-exposure",
    // whole-statement, not statement: subStatements() splits on dollar tags, so
    // a CREATE FUNCTION and its body land in different chunks and a rule about
    // the definition AS A WHOLE could never match. This pass splits on
    // semicolons only. Found by red-teaming the fix for the previous round.
    pass: "whole-statement",
    why:
      "a view runs with its owner's rights and a SECURITY DEFINER function with its definer's, so " +
      "either one selecting from auth.* hands those rows to whoever is granted it without RLS " +
      "being consulted. This leaks rather than deletes, reads as an ordinary migration, and " +
      "disclosure is the one thing a restore cannot undo",
    // Anchored on a FROM/JOIN target, so the pervasive and correct habit of
    // calling auth.uid() inside a SECURITY DEFINER function does not match. The
    // loose version flagged 9 files, every one legitimate. Measured: 0.
    test: (s) =>
      /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:VIEW|MATERIALIZED\s+VIEW)\b[\s\S]{0,800}?\b(?:FROM|JOIN)\s+(?:ONLY\s+)?"?(?:auth|vault)"?\s*\.\s*"?\w/i.test(
        s,
      ) ||
      /^CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\b[\s\S]{0,1200}?\bSECURITY\s+DEFINER\b[\s\S]{0,1200}?\b(?:FROM|JOIN)\s+(?:ONLY\s+)?"?(?:auth|vault)"?\s*\.\s*"?\w/i.test(
        s,
      ),
  },
  {
    id: "managed-schema-mutation",
    pass: "statement",
    why:
      "structural surgery on a schema Supabase owns (auth, storage, realtime, vault). Dropping a " +
      "trigger on auth.users is literally the second half of the reset_database script, and " +
      "redefining auth.uid() silently rewrites the meaning of every RLS policy in the database at " +
      "once without touching a single policy",
    // Anchored on the statement's TARGET, not on any mention of a managed
    // schema. The loose version of this rule produced 9 findings, every one of
    // them a function body that merely READS auth.uid() — the commonest correct
    // idiom in the tree. Reading auth.uid() is fine; owning it is not. Policy
    // churn and GRANTs on storage.objects are routine here and stay out, as do
    // foreign keys that REFERENCE auth.users. Measured: 0 findings on 179 files.
    test: (s) => {
      const M = "(?:auth|storage|realtime|vault|supabase_functions|graphql)";
      const alts = [
        `(?:ALTER|DROP)\\s+SCHEMA\\s+"?${M}"?\\b`,
        `CREATE\\s+(?:OR\\s+REPLACE\\s+)?(?:FUNCTION|PROCEDURE)\\s+"?${M}"?\\s*\\.`,
        `(?:ALTER|DROP)\\s+TABLE\\s+(?:IF\\s+EXISTS\\s+)?(?:ONLY\\s+)?"?${M}"?\\s*\\.`,
        `(?:DELETE\\s+FROM|UPDATE|TRUNCATE)\\s+(?:ONLY\\s+)?(?:TABLE\\s+)?"?${M}"?\\s*\\.`,
        `DROP\\s+TRIGGER\\s+(?:IF\\s+EXISTS\\s+)?[\\w"]+\\s+ON\\s+(?:ONLY\\s+)?"?${M}"?\\s*\\.`,
      ];
      return new RegExp(`^(?:${alts.join("|")})`, "i").test(s);
    },
  },
  {
    id: "permissive-client-policy",
    pass: "statement",
    why:
      "a policy with USING (true) for anon or PUBLIC publishes every row of the table on the " +
      "internet, because PostgREST exposes public tables directly under the anon key. This is the " +
      "drop-every-policy outcome reached by addition instead of subtraction, and it reads as " +
      "ordinary work in review",
    // Requires the CONJUNCTION: policy statement AND a client role AND a
    // literally-true predicate. USING (true) alone is routine for service_role.
    // This rule was almost left out, because the tree has 5 legitimate
    // instances on public reference catalogues (services, service_categories,
    // service_subcategories, service_types) and no amount of text can tell a
    // public catalogue from a payments table. It is in with those 3 files
    // allowlisted, because the alternative is that "anon can read every row of
    // public.profiles" merges silently.
    test: (s) =>
      /^(?:CREATE|ALTER)\s+POLICY\b/i.test(s) &&
      /\bTO\b[^;]{0,80}?\b(?:anon|authenticated|public)\b/i.test(s) &&
      /\bUSING\s*\(\s*true\s*\)/i.test(s),
  },
  {
    id: "lossy-or-unlogged",
    pass: "statement",
    why:
      "destroys data without a destructive verb: a narrowing ALTER COLUMN ... TYPE ... USING " +
      "silently discards every character or digit past the new width with no error, SET UNLOGGED " +
      "means the table's rows do not survive a crash, and DISABLE TRIGGER switches off the " +
      "integrity and audit logic that the rest of the schema assumes is running",
    // The USING form only. A widening change (varchar(20) -> text) needs no USING
    // clause, so requiring it is what keeps ordinary column widening quiet.
    // Measured: 0 findings on 179 files.
    test: (s) =>
      /^ALTER\s+TABLE\b[^;]{0,300}?(?:ALTER\s+COLUMN\b[^;]{0,200}?\bTYPE\b[^;]{0,200}?\bUSING\b|SET\s+UNLOGGED\b|DISABLE\s+TRIGGER\b)/i.test(
        s,
      ) ||
      // A narrowing target needs NO explicit USING: numeric -> integer is an
      // assignment cast Postgres applies by itself, rounding every row of a
      // money column silently and irreversibly. Requiring USING missed that
      // entirely. numeric(p,s) is excluded because money columns legitimately
      // get it (money_invariants.sql sets numeric(10,2)), and a widening change
      // to text names no length so it does not match either. Measured: 0.
      /^ALTER\s+TABLE\b[^;]{0,300}?\bALTER\s+(?:COLUMN\s+)?[\w"]+\s+(?:SET\s+DATA\s+)?TYPE\s+(?:integer|int|int4|int2|smallint|real|float4|char\s*\(|character\s*\(|varchar\s*\(|character\s+varying\s*\()/i.test(
        s,
      ),
  },
  {
    id: "storage-purge",
    pass: "both",
    why:
      "deleting storage.objects or storage.buckets rows in SQL bypasses the Storage API, so the " +
      "S3 blobs survive as orphans that are still billed but unlistable and unservable, and the " +
      "owner, mime type and timestamps are gone",
    test: (t) =>
      /\b(?:DELETE\s+FROM|TRUNCATE|DROP\s+TABLE)\s+(?:ONLY\s+)?"?storage"?\.\s*"?(?:objects|buckets)"?/i.test(
        t,
      ),
  },
  {
    id: "auth-credential-write",
    pass: "both",
    why:
      "writes auth.users, where credentials exist nowhere else — a password hash cannot be " +
      "derived from anything, so a bad predicate here is not recoverable from a row-level " +
      "restore. Fires on ANY write, scoped or not, because a WHERE clause is not proof of scope",
    test: (t) => /\bUPDATE\s+(?:ONLY\s+)?"?auth"?\.\s*"?users"?\b/i.test(t),
  },
  {
    id: "query-generated-ddl",
    pass: "literal",
    why:
      "\\gexec executes whatever the previous query returned, so the statements that actually run " +
      "are not in the file at all and cannot be reviewed. \\g and \\watch re-send a buffer the " +
      "same way",
    test: (t) => /^[ \t]*\\(?:gexec|gdesc|g|crosstabview|watch)\b/im.test(t),
  },
  {
    id: "tautological-where",
    pass: "statement",
    why:
      "a WHERE clause that is always true deletes or rewrites every row, so it is an unqualified " +
      "statement wearing a predicate",
    test: (s) => {
      if (!/^(?:DELETE\s+FROM|UPDATE)\b/i.test(s)) return false;
      const w = /\bWHERE\b(.*)$/i.exec(s);
      if (!w) return false;
      const pred = w[1]
        .replace(/[()\s]+/g, " ")
        .trim()
        .replace(/;$/, "");
      // Each of these is true for every row, so the predicate is decoration.
      // "WHERE id IS NOT NULL" on a primary key and "WHERE id = id" both
      // destroyed every row while passing the earlier 1=1/true check.
      if (/^(?:1\s*=\s*1|true)$/i.test(pred)) return true;
      if (/^[\w."]+\s+IS\s+NOT\s+NULL$/i.test(pred)) return true;
      const selfEq = /^([\w."]+)\s*=\s*([\w."]+)$/.exec(pred);
      if (selfEq && selfEq[1].toLowerCase() === selfEq[2].toLowerCase())
        return true;
      return false;
    },
  },
  {
    id: "unparseable",
    pass: "anomaly",
    why:
      "the file has an unterminated string, dollar quote or block comment, so this guard " +
      "cannot tell code from text in it and everything after that point was blanked — a " +
      "destructive statement there would be invisible, so the file is rejected rather than trusted",
    // Fail CLOSED. Before this rule existed, "SELECT 'oops;" followed by
    // DROP SCHEMA public CASCADE produced no findings at all, because the
    // unterminated literal swallowed the rest of the file.
    test: (anomalies) => anomalies.length > 0,
  },
  {
    id: "implausible-version",
    pass: "filename",
    why: `a version below ${MIN_VERSION} sorts before every real migration, so db push applies it FIRST -- this is the ordering half of the reset_database hazard, independent of what the file contains`,
    test: (basename) => {
      const m = /(\d{14})_/.exec(basename);
      if (!m) return false;
      return Number(m[1]) < MIN_VERSION;
    },
  },
];

// ---------------------------------------------------------------------------
// Scanning
// ---------------------------------------------------------------------------

/**
 * Every line of `text` the rule matches on its own, so the report can name all
 * of them. Returns [] for a rule that only matches across lines (a catalog
 * loop spans many), in which case the caller reports the file without a line.
 */
function matchingLines(text, rule) {
  const out = [];
  const lines = text.split("\n");
  for (let n = 0; n < lines.length; n++) {
    const line =
      rule.pass === "statement"
        ? lines[n].replace(/\s+/g, " ").trim()
        : lines[n];
    if (line && rule.test(line)) out.push(n + 1);
  }
  return out;
}

/** Returns [{ rule, file, line }] for one file. */
export function scanFile(basename, sql) {
  const anomalies = [];
  const noStrings = strip(sql, { strings: true, anomalies });
  const withStrings = strip(sql, { strings: false });
  const stmts = subStatements(noStrings);
  const wholeStmts = statements(noStrings);
  const found = [];

  for (const rule of RULES) {
    let hit = false;
    if (rule.pass === "filename") hit = rule.test(basename);
    else if (rule.pass === "anomaly") hit = rule.test(anomalies);
    else if (rule.pass === "literal") hit = rule.test(noStrings);
    else if (rule.pass === "dynamic") hit = rule.test(withStrings);
    else if (rule.pass === "both")
      hit = rule.test(noStrings) || rule.test(withStrings);
    else if (rule.pass === "statement") hit = stmts.some((s) => rule.test(s));
    else if (rule.pass === "whole-statement")
      hit = wholeStmts.some((s) => rule.test(s));

    if (hit) {
      const lines =
        rule.pass === "filename" || rule.pass === "anomaly"
          ? []
          : matchingLines(
              rule.pass === "dynamic" || rule.pass === "both"
                ? withStrings
                : noStrings,
              rule,
            );
      found.push({
        rule: rule.id,
        file: basename,
        lines,
        ...(rule.pass === "anomaly" ? { detail: anomalies.join("; ") } : {}),
      });
    }
  }
  return found;
}

/**
 * Versions carried by more than one file. Two migrations sharing a version is
 * an ordering hazard of the same family as the reset script: the ledger records
 * one row per version, so whichever applies second is recorded as already
 * applied and is then silently skipped on every later replay — including the
 * replay that builds a fresh environment. Repo-level, so it cannot live in a
 * per-file rule.
 */
export function duplicateVersions(filenames) {
  const byVersion = new Map();
  for (const f of filenames) {
    const m = /^(\d{14})_/.exec(f);
    if (!m) continue;
    if (!byVersion.has(m[1])) byVersion.set(m[1], []);
    byVersion.get(m[1]).push(f);
  }
  return [...byVersion.entries()]
    .filter(([, files]) => files.length > 1)
    .map(([version, files]) => ({ version, files: files.sort() }))
    .sort((a, b) => a.version.localeCompare(b.version));
}

export function readAllowlist(text) {
  return new Set(
    text
      .split(/\r?\n/)
      .map((l) => l.replace(/#.*$/, "").trim().replace(/\s+/g, " "))
      .filter(Boolean),
  );
}

/** Fails on movement in either direction. */
export function compare(findings, allowlist) {
  const keys = new Set(findings.map((f) => `${f.rule} ${f.file}`));
  const unexpected = findings.filter(
    (f) => !allowlist.has(`${f.rule} ${f.file}`),
  );
  const stale = [...allowlist].filter((k) => !keys.has(k)).sort();
  return {
    unexpected,
    stale,
    ok: unexpected.length === 0 && stale.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Self-test
// ---------------------------------------------------------------------------

/**
 * The shapes below are the point of the whole script. If an edit to a regex
 * stops one of them being detected, this fails. A guard whose own test cannot
 * fail is decoration, so every POSITIVE case asserts a specific rule fires and
 * every NEGATIVE case asserts the tree's real, legitimate SQL does not.
 */
function selfTest() {
  // The real thing, trimmed to its load-bearing lines.
  const RESET_SCRIPT = `
SET session_replication_role = 'replica';
DO $$
DECLARE r RECORD;
BEGIN
    FOR r IN (SELECT tablename FROM pg_tables WHERE schemaname = 'public') LOOP
        EXECUTE 'DROP TABLE IF EXISTS public.' || quote_ident(r.tablename) || ' CASCADE';
    END LOOP;
END $$;
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
`;

  const positives = [
    [
      "reset script: catalog loop",
      "00000000000000_reset_database.sql",
      RESET_SCRIPT,
      "catalog-loop-drop",
    ],
    [
      "reset script: dynamic drop",
      "00000000000000_reset_database.sql",
      RESET_SCRIPT,
      "dynamic-drop",
    ],
    [
      "reset script: triggers off",
      "00000000000000_reset_database.sql",
      RESET_SCRIPT,
      "replication-role",
    ],
    [
      "reset script: version floor",
      "00000000000000_reset_database.sql",
      RESET_SCRIPT,
      "implausible-version",
    ],
    [
      "drop schema",
      "20260101000000_x.sql",
      "DROP SCHEMA public CASCADE;",
      "drop-schema",
    ],
    [
      "drop database",
      "20260101000000_x.sql",
      "DROP DATABASE mitasafi;",
      "drop-database",
    ],
    ["drop owned", "20260101000000_x.sql", "DROP OWNED BY anon;", "drop-owned"],
    [
      "drop role",
      "20260101000000_x.sql",
      "DROP ROLE authenticated;",
      "drop-role",
    ],
    [
      "truncate",
      "20260101000000_x.sql",
      "TRUNCATE public.bookings CASCADE;",
      "truncate",
    ],
    [
      "delete without where",
      "20260101000000_x.sql",
      "DELETE FROM public.bookings;",
      "delete-no-where",
    ],
    [
      "update without where",
      "20260101000000_x.sql",
      "UPDATE public.bookings SET status = 'x';",
      "update-no-where",
    ],
    [
      "rls disabled",
      "20260101000000_x.sql",
      "ALTER TABLE public.bookings DISABLE ROW LEVEL SECURITY;",
      "disable-rls",
    ],
    [
      "grant all to anon",
      "20260101000000_x.sql",
      "GRANT ALL ON public.bookings TO anon;",
      "grant-all-public-role",
    ],
    [
      "ledger rewrite",
      "20260101000000_x.sql",
      "DELETE FROM supabase_migrations.schema_migrations WHERE version = '1';",
      "ledger-write",
    ],
    [
      "auth users emptied",
      "20260101000000_x.sql",
      "DELETE FROM auth.users WHERE id IS NOT NULL;",
      "auth-table-write",
    ],
    [
      "drop extension",
      "20260101000000_x.sql",
      "DROP EXTENSION pgcrypto CASCADE;",
      "drop-extension",
    ],
    [
      "copy from program",
      "20260101000000_x.sql",
      "COPY t FROM PROGRAM 'curl evil';",
      "copy-from-program",
    ],
    [
      "psql include",
      "20260101000000_x.sql",
      "\\i /tmp/teardown.sql",
      "psql-meta-command",
    ],
    [
      "alter system",
      "20260101000000_x.sql",
      "ALTER SYSTEM SET fsync = off;",
      "alter-system",
    ],
    // Evasion attempts must still be caught.
    [
      "case and spacing evasion",
      "20260101000000_x.sql",
      "dRoP   \t SCHEMA  public   CASCADE;",
      "drop-schema",
    ],
    [
      "comment inside statement",
      "20260101000000_x.sql",
      "DROP /* sneaky */ SCHEMA public;",
      "drop-schema",
    ],
    [
      "custom dollar tag",
      "20260101000000_x.sql",
      "DO $teardown$ BEGIN EXECUTE 'TRUNCATE public.bookings'; END $teardown$;",
      "dynamic-drop",
    ],
    [
      "truncate via execute",
      "20260101000000_x.sql",
      "DO $$ BEGIN EXECUTE 'TRUNCATE ' || 'public.bookings'; END $$;",
      "dynamic-drop",
    ],
    // Both of these passed with ZERO findings before the lexer was fixed. The
    // E-string desynchronised the quote scanner; the unterminated literal
    // blanked the rest of the file. Each is a hole that fails OPEN, so each
    // gets a permanent case here.
    [
      "E-string escape then teardown",
      "20260101000000_x.sql",
      "SELECT E'\\'';\nDROP SCHEMA public CASCADE;",
      "drop-schema",
    ],
    [
      "unterminated literal hiding the rest",
      "20260101000000_x.sql",
      "SELECT 'oops;\nDROP SCHEMA public CASCADE;",
      "unparseable",
    ],
    [
      "unterminated dollar quote",
      "20260101000000_x.sql",
      "DO $$ BEGIN TRUNCATE public.bookings;",
      "unparseable",
    ],
    [
      "unterminated block comment",
      "20260101000000_x.sql",
      "/* never closed\nDROP SCHEMA public CASCADE;",
      "unparseable",
    ],
    // All seven of these were verified MISSED before the rules below existed.
    // The first two are the reason the catastrophic rules run on both passes:
    // a rule that only reads string-stripped text cannot see the dynamic form
    // of the thing it guards.
    [
      "RLS disabled dynamically",
      "20260101000000_x.sql",
      "DO $$ DECLARE t text; BEGIN FOREACH t IN ARRAY ARRAY['bookings'] LOOP EXECUTE format('ALTER TABLE public.%I DISABLE ROW LEVEL SECURITY', t); END LOOP; END $$;",
      "disable-rls",
    ],
    [
      "every policy dropped by catalog loop",
      "20260101000000_x.sql",
      "DO $$ DECLARE r RECORD; BEGIN FOR r IN (SELECT policyname, tablename FROM pg_policies WHERE schemaname='public') LOOP EXECUTE format('DROP POLICY %I ON public.%I', r.policyname, r.tablename); END LOOP; END $$;",
      "catalog-loop-drop",
    ],
    [
      "credentials rewritten",
      "20260101000000_x.sql",
      "UPDATE auth.users SET encrypted_password = NULL;",
      "auth-credential-write",
    ],
    [
      "storage objects purged",
      "20260101000000_x.sql",
      "DELETE FROM storage.objects WHERE bucket_id IS NOT NULL;",
      "storage-purge",
    ],
    [
      "rls un-forced",
      "20260101000000_x.sql",
      "ALTER TABLE public.bookings NO FORCE ROW LEVEL SECURITY;",
      "rls-weakened",
    ],
    [
      "anon granted BYPASSRLS",
      "20260101000000_x.sql",
      "ALTER ROLE anon BYPASSRLS;",
      "bypass-rls-role",
    ],
    [
      "query-generated DDL",
      "20260101000000_x.sql",
      "SELECT 'DROP TABLE '||tablename FROM pg_tables;\n\\gexec",
      "query-generated-ddl",
    ],
    [
      "tautological predicate",
      "20260101000000_x.sql",
      "DELETE FROM public.bookings WHERE 1=1;",
      "tautological-where",
    ],
    // The reset script's OTHER half. It dropped this exact trigger, and for a
    // while this guard did not notice.
    [
      "trigger dropped on auth.users",
      "20260101000000_x.sql",
      "DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;",
      "managed-schema-mutation",
    ],
    [
      "auth.uid() redefined",
      "20260101000000_x.sql",
      "CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid AS $$ SELECT '11111111-1111-4111-8111-111111111111'::uuid $$ LANGUAGE sql;",
      "managed-schema-mutation",
    ],
    [
      "auth schema renamed",
      "20260101000000_x.sql",
      "ALTER SCHEMA auth RENAME TO auth_old;",
      "managed-schema-mutation",
    ],
    [
      "anon granted SUPERUSER",
      "20260101000000_x.sql",
      "ALTER ROLE anon SUPERUSER;",
      "bypass-rls-role",
    ],
    [
      "lossy type narrowing",
      "20260101000000_x.sql",
      "ALTER TABLE public.profiles ALTER COLUMN phone TYPE varchar(3) USING phone::varchar(3);",
      "lossy-or-unlogged",
    ],
    [
      "table set unlogged",
      "20260101000000_x.sql",
      "ALTER TABLE public.bookings SET UNLOGGED;",
      "lossy-or-unlogged",
    ],
    [
      "triggers disabled",
      "20260101000000_x.sql",
      "ALTER TABLE public.bookings DISABLE TRIGGER ALL;",
      "lossy-or-unlogged",
    ],
    [
      "psql backslash-g re-sends the buffer",
      "20260101000000_x.sql",
      "SELECT 'DROP TABLE x';\n\\g",
      "query-generated-ddl",
    ],
    // Found by red-teaming this guard. Every one of these passed with ZERO
    // findings. The first two are the worst kind: the migration itself destroys
    // nothing, so CI going green IS the delivery mechanism, and the damage
    // lands on the next ordinary write. update_updated_at() is real and wired
    // to 32 triggers in this schema.
    [
      "destruction armed in a hot trigger function",
      "20260101000000_x.sql",
      "CREATE OR REPLACE FUNCTION update_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN DELETE FROM public.payments; NEW.updated_at = now(); RETURN NEW; END; $$;",
      "delete-no-where",
    ],
    [
      "truncate armed in a function body",
      "20260101000000_x.sql",
      "CREATE OR REPLACE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN TRUNCATE public.booking_payments CASCADE; RETURN NEW; END; $$;",
      "truncate",
    ],
    [
      "IS NOT NULL on a primary key is a tautology",
      "20260101000000_x.sql",
      "DELETE FROM public.payments WHERE id IS NOT NULL;",
      "tautological-where",
    ],
    [
      "a column compared to itself is a tautology",
      "20260101000000_x.sql",
      "UPDATE public.payments SET amount_cents = 0 WHERE id = id;",
      "tautological-where",
    ],
    [
      "every row of profiles published to anon",
      "20260101000000_x.sql",
      "CREATE POLICY p_all ON public.profiles FOR SELECT TO anon USING (true);",
      "permissive-client-policy",
    ],
    // Second red-team round. All seven passed with zero findings.
    [
      "unqualified DELETE built at run time",
      "20260101000000_x.sql",
      "DO $$ BEGIN EXECUTE 'DELETE FROM public.payments'; END $$;",
      "dynamic-dml",
    ],
    [
      "unqualified UPDATE built at run time",
      "20260101000000_x.sql",
      "DO $$ BEGIN EXECUTE 'UPDATE public.payments SET amount_cents = 0'; END $$;",
      "dynamic-dml",
    ],
    // A body with no BEGIN, so only the dollar-tag split finds it.
    [
      "truncate in a body with no BEGIN",
      "20260101000000_x.sql",
      "CREATE OR REPLACE FUNCTION f() RETURNS trigger LANGUAGE plpgsql AS $$ TRUNCATE public.payments; $$;",
      "truncate",
    ],
    [
      "already-broad role granted to anon",
      "20260101000000_x.sql",
      "GRANT authenticated TO anon;",
      "bypass-rls-role",
    ],
    [
      "every row published to any signed-in user",
      "20260101000000_x.sql",
      "CREATE POLICY p ON public.profiles FOR SELECT TO authenticated USING (true);",
      "permissive-client-policy",
    ],
    [
      "a view over auth.users",
      "20260101000000_x.sql",
      "CREATE VIEW public.leak AS SELECT id, email, encrypted_password FROM auth.users;",
      "managed-schema-exposure",
    ],
    [
      "a SECURITY DEFINER function over auth.users",
      "20260101000000_x.sql",
      "CREATE FUNCTION public.leak() RETURNS SETOF auth.users LANGUAGE sql SECURITY DEFINER AS $$ SELECT * FROM auth.users $$;",
      "managed-schema-exposure",
    ],
    // numeric -> integer is an assignment cast, so Postgres supplies the USING
    // itself and the money column is rounded with no USING in the text.
    [
      "silent rounding with no USING clause",
      "20260101000000_x.sql",
      "ALTER TABLE public.payments ALTER COLUMN total_amount TYPE integer;",
      "lossy-or-unlogged",
    ],
  ];

  /**
   * Known uncovered. Static text analysis cannot see a verb assembled from
   * pieces, and the header says so. This is asserted as UNCOVERED on purpose:
   * if a future change starts catching it, this case fails and the header's
   * claim has to be corrected rather than quietly left wrong.
   */
  const knownUncovered = [
    [
      "split keyword concatenation",
      "20260101000000_x.sql",
      "DO $$ BEGIN EXECUTE 'DR' || 'OP TABLE public.bookings CASCADE'; END $$;",
    ],
  ];

  const negatives = [
    // Every one of these is real SQL from this tree, or a near-copy of it.
    [
      "revoking the TRUNCATE privilege",
      "a.sql",
      "REVOKE DELETE, TRUNCATE ON public.service_providers FROM anon;",
    ],
    [
      "revoking a write surface",
      "a.sql",
      "REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.bookings FROM anon, authenticated;",
    ],
    [
      "a commented-out grant",
      "a.sql",
      "--   GRANT DELETE, TRUNCATE ON public.service_providers TO anon, authenticated;",
    ],
    [
      "a comment that shouts",
      "a.sql",
      "-- WARNING: this will DELETE ALL DATA and DROP SCHEMA public",
    ],
    [
      "a block comment",
      "a.sql",
      "/* DROP DATABASE everything; TRUNCATE all; */ SELECT 1;",
    ],
    [
      "an error message mentioning drops",
      "a.sql",
      "DO $$ BEGIN RAISE EXCEPTION 'do not DROP TABLE or TRUNCATE here'; END $$;",
    ],
    [
      "scoped delete in a trigger body",
      "a.sql",
      "CREATE FUNCTION f() RETURNS trigger AS $$ BEGIN DELETE FROM public.announcements WHERE user_id = OLD.id; RETURN OLD; END $$ LANGUAGE plpgsql;",
    ],
    [
      "scoped update",
      "a.sql",
      "UPDATE public.bookings SET status = 'done' WHERE id = $1;",
    ],
    [
      "routine policy churn",
      "a.sql",
      "DROP POLICY IF EXISTS p ON public.bookings; CREATE POLICY p ON public.bookings FOR SELECT USING (true);",
    ],
    [
      "routine trigger churn",
      "a.sql",
      "DROP TRIGGER IF EXISTS t ON public.bookings;",
    ],
    [
      "function replacement",
      "a.sql",
      "CREATE OR REPLACE FUNCTION public.f() RETURNS void AS $$ BEGIN END $$ LANGUAGE plpgsql;",
    ],
    [
      "enabling RLS",
      "a.sql",
      "ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;",
    ],
    ["a narrow grant", "a.sql", "GRANT SELECT ON public.bookings TO anon;"],
    ["an index drop", "a.sql", "DROP INDEX IF EXISTS idx_bookings_created_at;"],
    [
      "a catalog read with no drop",
      "a.sql",
      "DO $$ DECLARE r RECORD; BEGIN FOR r IN (SELECT tablename FROM pg_tables) LOOP RAISE NOTICE '%', r.tablename; END LOOP; END $$;",
    ],
    // A legitimate E-string must not trip the unparseable rule now that the
    // lexer honours backslash escapes.
    ["a well-formed E-string", "a.sql", "SELECT E'it\\'s fine' AS note;"],
    ["doubled quotes", "a.sql", "SELECT 'it''s fine' AS note;"],
    [
      "a dollar-quoted body with positional params",
      "a.sql",
      "CREATE FUNCTION f(int) RETURNS int AS $$ SELECT $1 + 1; $$ LANGUAGE sql;",
    ],
    [
      "nested dollar tags",
      "a.sql",
      "DO $outer$ BEGIN EXECUTE $inner$ SELECT 1 $inner$; END $outer$;",
    ],
    // These five are why managed-schema-mutation is target-anchored and why
    // lossy-or-unlogged requires the USING clause. Reading auth.uid() in a
    // function body, churning storage policies, granting on storage.objects,
    // referencing auth.users from a foreign key and widening a column are all
    // routine here. The loose version of the managed-schema rule flagged the
    // first of these 9 times across the real tree.
    [
      "a body that reads auth.uid()",
      "a.sql",
      "CREATE OR REPLACE FUNCTION public.f() RETURNS uuid AS $$ SELECT auth.uid() $$ LANGUAGE sql;",
    ],
    [
      "storage policy churn",
      "a.sql",
      'DROP POLICY IF EXISTS "Public can view avatars" ON storage.objects;',
    ],
    [
      "a grant on storage.objects",
      "a.sql",
      "GRANT SELECT ON storage.objects TO anon;",
    ],
    [
      "a foreign key to auth.users",
      "a.sql",
      "ALTER TABLE public.p ADD COLUMN reviewed_by UUID REFERENCES auth.users(id);",
    ],
    [
      "widening a column",
      "a.sql",
      "ALTER TABLE public.profiles ALTER COLUMN phone TYPE text;",
    ],
    // A dollar-quoted body is itself a literal, so an apostrophe in it is
    // prose. This legal statement was reported as unparseable until the
    // unterminated-literal anomaly was restricted to depth 0.
    [
      "an apostrophe inside a dollar-quoted comment",
      "a.sql",
      "COMMENT ON TABLE public.bookings IS $$it's a booking$$;",
    ],
    // Sub-statement splitting must not tear the WHERE off a scoped statement.
    // This is why BEGIN and LOOP are split on and THEN, ELSE and END are not.
    [
      "a CASE expression in a scoped update",
      "a.sql",
      "UPDATE public.b SET s = CASE WHEN a THEN 1 ELSE 2 END WHERE id = 5;",
    ],
    [
      "service_role with USING (true)",
      "a.sql",
      "CREATE POLICY x ON public.bookings FOR ALL TO service_role USING (true) WITH CHECK (true);",
    ],
    // These three are why managed-schema-exposure is anchored on a FROM/JOIN
    // target and why lossy-or-unlogged excludes numeric(p,s). All are real
    // patterns from this tree; the loose versions flagged them.
    [
      "an owner-rights view over a public table",
      "a.sql",
      "CREATE VIEW public.profiles_public WITH (security_invoker = false) AS SELECT p.id FROM public.profiles p;",
    ],
    [
      "a SECURITY DEFINER function calling auth.uid()",
      "a.sql",
      "CREATE OR REPLACE FUNCTION public.f() RETURNS void LANGUAGE sql SECURITY DEFINER AS $$ SELECT 1 FROM public.t WHERE user_id = auth.uid() $$;",
    ],
    [
      "a money column given numeric(10,2)",
      "a.sql",
      "ALTER TABLE public.service_providers ALTER COLUMN min_price TYPE numeric(10,2);",
    ],
  ];

  let bad = 0;

  for (const [name, file, sql, wantRule] of positives) {
    const hits = scanFile(file, sql).map((f) => f.rule);
    if (!hits.includes(wantRule)) {
      bad++;
      console.error(
        `  SELF-TEST FAIL positive "${name}": expected ${wantRule}, got [${hits.join(", ") || "nothing"}]`,
      );
    }
  }

  for (const [name, file, sql] of negatives) {
    const hits = scanFile(file, sql).map((f) => f.rule);
    if (hits.length) {
      bad++;
      console.error(
        `  SELF-TEST FAIL negative "${name}": should be clean, fired [${hits.join(", ")}]`,
      );
    }
  }

  for (const [name, file, sql] of knownUncovered) {
    const hits = scanFile(file, sql).map((f) => f.rule);
    if (hits.length) {
      bad++;
      console.error(
        `  SELF-TEST FAIL known-uncovered "${name}": now fires [${hits.join(", ")}]. ` +
          `That is an improvement, but the header claims this is NOT covered — ` +
          `update the header and move this case to positives.`,
      );
    }
  }

  // Duplicate versions, which are a repo-level hazard no per-file rule can see.
  const dupeCases = [
    [["20260101000000_a.sql", "20260101000001_b.sql"], 0],
    [["20260101000000_a.sql", "20260101000000_b.sql"], 1],
    [
      ["20260101000000_a.sql", "20260101000000_b.sql", "20260101000000_c.sql"],
      1,
    ],
    [["_skip_20260101000000_a.sql", "20260101000000_b.sql"], 0], // no 14-digit prefix, so not a version
  ];
  for (const [files, wantCount] of dupeCases) {
    const got = duplicateVersions(files).length;
    if (got !== wantCount) {
      bad++;
      console.error(
        `  SELF-TEST FAIL duplicateVersions(${JSON.stringify(files)}) = ${got}, want ${wantCount}`,
      );
    }
  }

  // The allowlist must fail in both directions.
  const movement = [
    [[{ rule: "drop-table", file: "a.sql" }], ["drop-table a.sql"], true],
    [[], [], true],
    [[{ rule: "drop-table", file: "a.sql" }], [], false], // new finding
    [[], ["drop-table a.sql"], false], // stale entry
    // Excusing one rule must not excuse another in the same file.
    [[{ rule: "drop-schema", file: "a.sql" }], ["drop-table a.sql"], false],
  ];
  for (const [findings, allow, expectOk] of movement) {
    const r = compare(findings, new Set(allow));
    if (r.ok !== expectOk) {
      bad++;
      console.error(
        `  SELF-TEST FAIL allowlist ${JSON.stringify(findings)} vs ${JSON.stringify(allow)} ok=${r.ok} want ${expectOk}`,
      );
    }
  }

  const windowsAllowlist = readAllowlist(
    "# Reviewed migrations\r\n\r\ndrop-table a.sql # Existing exception\r\n",
  );
  if (windowsAllowlist.size !== 1 || !windowsAllowlist.has("drop-table a.sql")) {
    bad++;
    console.error("  SELF-TEST FAIL Windows allowlist line endings");
  }

  // Line numbers must survive stripping, or the report points at the wrong place.
  const lineProbe = scanFile(
    "20260101000000_x.sql",
    "SELECT 1;\n-- padding\n\nDROP SCHEMA public;\n",
  );
  const ds = lineProbe.find((f) => f.rule === "drop-schema");
  if (!ds || ds.lines.join() !== "4") {
    bad++;
    console.error(
      `  SELF-TEST FAIL line number: expected drop-schema on line 4, got ${ds ? ds.lines.join() : "no hit"}`,
    );
  }

  // Both occurrences must be reported, not just the first. A reviewer reading
  // one allowlist entry needs to know everything that entry covers.
  const multi = scanFile(
    "20260101000000_x.sql",
    "DROP TABLE a;\nSELECT 1;\nDROP TABLE b;\n",
  );
  const dt = multi.find((f) => f.rule === "drop-table");
  if (!dt || dt.lines.join() !== "1,3") {
    bad++;
    console.error(
      `  SELF-TEST FAIL multi-occurrence: expected lines 1,3, got ${dt ? dt.lines.join() : "no hit"}`,
    );
  }

  const total =
    positives.length +
    negatives.length +
    knownUncovered.length +
    movement.length +
    3;
  if (bad) {
    console.error(`self-test: ${bad} of ${total} case(s) wrong`);
    process.exit(1);
  }
  console.log(
    `self-test: ${total}/${total} ok — ${positives.length} destructive shapes detected ` +
      `(the real reset script among them, via catalog loop, dynamic drop, triggers-off and version floor), ` +
      `${negatives.length} legitimate statements left alone, ${knownUncovered.length} documented as uncovered, ` +
      `allowlist fails both ways, line numbers survive stripping`,
  );
}

// ---------------------------------------------------------------------------

function main() {
  if (process.argv.includes("--self-test")) {
    selfTest();
    return;
  }

  if (!existsSync(MIGRATIONS_DIR)) {
    console.error(`${MIGRATIONS_DIR} not found. Run from the repository root.`);
    process.exit(2);
  }

  // No skip list, deliberately. See the header.
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  if (files.length === 0) {
    console.error("No migrations found. Refusing to report success.");
    process.exit(1);
  }

  const allowlist = existsSync(ALLOWLIST_FILE)
    ? readAllowlist(readFileSync(ALLOWLIST_FILE, "utf8"))
    : new Set();

  const findings = [];
  for (const file of files) {
    findings.push(
      ...scanFile(file, readFileSync(join(MIGRATIONS_DIR, file), "utf8")),
    );
  }

  const dupes = duplicateVersions(files);
  const { unexpected, stale, ok: allowlistOk } = compare(findings, allowlist);
  const ok = allowlistOk && dupes.length === 0;
  const byRule = new Map();
  for (const f of findings) byRule.set(f.rule, (byRule.get(f.rule) ?? 0) + 1);

  console.log(
    `scanned ${files.length} migration(s) against ${RULES.length} rules: ` +
      `${findings.length} finding(s), ${allowlist.size} allowed`,
  );

  if (unexpected.length) {
    console.log(
      "\nDESTRUCTIVE statement(s) in a migration — this is the regression:\n",
    );
    for (const f of unexpected) {
      const rule = RULES.find((r) => r.id === f.rule);
      // Every matching line, not just the first: one allowlist entry covers a
      // whole file for a rule, so a reviewer has to see all of what it covers.
      const where = f.lines.length
        ? `:${f.lines.join(",")}${f.lines.length > 1 ? ` (${f.lines.length} occurrences)` : ""}`
        : "";
      console.log(`  ${f.file}${where}`);
      console.log(`      ${f.rule}: ${rule.why}`);
    }
    console.log(
      "\nA migration runs against production. If this statement is genuinely\n" +
        "intended, scope it (add a WHERE, name the table, use IF EXISTS on an\n" +
        "object you create in the same file) rather than adding it to the\n" +
        `allowlist. ${ALLOWLIST_FILE} is for the historical entries already there.`,
    );
  }

  if (dupes.length) {
    console.log(
      "\nDUPLICATE migration version(s) — the ledger holds one row per version, so the",
    );
    console.log(
      "second file to apply is recorded as already applied and then silently skipped",
    );
    console.log(
      "on every later replay, including the one that builds a fresh environment:\n",
    );
    for (const d of dupes)
      console.log(`  ${d.version}\n      ${d.files.join("\n      ")}`);
  }

  if (stale.length) {
    console.log(
      `\nAllowlist entries with no matching finding — remove them from ${ALLOWLIST_FILE}:`,
    );
    for (const k of stale) console.log(`  ${k}`);
    console.log("\nA stale allowlist stops being evidence of anything.");
  }

  if (ok) {
    const summary = [...byRule.entries()]
      .map(([r, n]) => `${r}=${n}`)
      .join(" ");
    console.log(
      `no unguarded destructive statements${summary ? ` (allowed: ${summary})` : ""}`,
    );
  }

  process.exit(ok ? 0 : 1);
}

// Only run when invoked as a script. Without this the exported helpers above
// cannot be imported and tested, because main() would execute (and exit) on
// import. mutate-identity-guards.mjs had exactly this defect in 0fb622f.
const invokedDirectly = (process.argv[1] ?? "").endsWith(
  "check-destructive-migrations.mjs",
);
if (invokedDirectly) main();
