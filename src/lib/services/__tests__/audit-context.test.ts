/**
 * This function was written six times and three of the copies threw.
 *
 * A PostgREST builder is a THENABLE, not a Promise: it has .then and it does
 * not have .catch. Three copies did `admin.rpc(...).catch(...)` and died with
 * "TypeError: a.rpc(...).catch is not a function", taking submitQuote,
 * fileDispute and initiatePayment with them. The other three wrapped the
 * builder in Promise.resolve first and were fine.
 *
 * The fake below reproduces that exact shape, so these tests fail against the
 * broken form and pass against the fixed one.
 */
import { setAuditContext } from "@/lib/services/audit-context";

/**
 * A thenable with no .catch — i.e. what supabase-js actually returns.
 * The signature mirrors PromiseLike exactly, including the nullable handlers,
 * so the fake is type-compatible with the real builder rather than a loose
 * stand-in that only looks like one.
 */
function builderLike<T>(value: T): PromiseLike<T> {
  return {
    then<T1 = T, T2 = never>(
      onFulfilled?: ((v: T) => T1 | PromiseLike<T1>) | null,
      onRejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
    ): PromiseLike<T1 | T2> {
      return Promise.resolve(value).then(onFulfilled, onRejected);
    },
    // deliberately no catch, no finally
  };
}

/** The same shape, but the underlying call fails. Still no .catch. */
function rejectingBuilderLike(): PromiseLike<never> {
  return {
    then<T1 = never, T2 = never>(
      _onFulfilled?: ((v: never) => T1 | PromiseLike<T1>) | null,
      onRejected?: ((reason: unknown) => T2 | PromiseLike<T2>) | null,
    ): PromiseLike<T1 | T2> {
      return Promise.reject(new Error("rpc failed")).then(
        _onFulfilled,
        onRejected,
      );
    },
  };
}

function fakeAdmin(behaviour: "ok" | "reject" = "ok") {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  return {
    calls,
    rpc(fn: string, args: Record<string, unknown>) {
      calls.push({ fn, args });
      return behaviour === "ok"
        ? builderLike({ data: null, error: null })
        : rejectingBuilderLike();
    },
  };
}

describe("the fake matches what supabase-js returns", () => {
  it("is a thenable with no .catch, or these tests prove nothing", () => {
    const b = builderLike(1) as unknown as Record<string, unknown>;
    expect(typeof b.then).toBe("function");
    expect(b.catch).toBeUndefined();
  });

  it("the broken form really does throw on this shape", () => {
    // The exact expression the three broken copies evaluated. Reached through
    // an explicit cast rather than @ts-expect-error: prettier reflows this
    // call across lines, which moves the directive off the erroring line and
    // turns it into an "unused directive" error of its own.
    const builder = fakeAdmin().rpc("set_config", { setting: "a", value: "b" });
    const asBroken = builder as unknown as {
      catch: (f: () => unknown) => unknown;
    };
    expect(() => asBroken.catch(() => undefined)).toThrow(TypeError);
  });
});

describe("setAuditContext", () => {
  it("sets both session variables", async () => {
    const admin = fakeAdmin();
    await setAuditContext(admin, "user-1", "provider");
    expect(admin.calls).toEqual([
      {
        fn: "set_config",
        args: { setting: "app.current_user_id", value: "user-1" },
      },
      {
        fn: "set_config",
        args: { setting: "app.current_user_role", value: "provider" },
      },
    ]);
  });

  it("resolves against a thenable that has no .catch", async () => {
    // The regression itself. Against the unwrapped implementation this rejects
    // with "TypeError: ... .catch is not a function".
    await expect(
      setAuditContext(fakeAdmin(), "user-1", "customer"),
    ).resolves.toBeUndefined();
  });

  it("swallows an rpc failure rather than failing the caller's action", async () => {
    // Deliberate and unchanged from all six copies: losing audit attribution
    // must not fail the payment or quote the caller was making.
    await expect(
      setAuditContext(fakeAdmin("reject"), "user-1", "admin"),
    ).resolves.toBeUndefined();
  });

  it.each(["provider", "customer", "admin"] as const)(
    "carries the %s role",
    async (role) => {
      const admin = fakeAdmin();
      await setAuditContext(admin, "u", role);
      expect(admin.calls[1].args.value).toBe(role);
    },
  );
});

describe("there is only one implementation", () => {
  const { execSync } =
    require("child_process") as typeof import("child_process");
  const { readFileSync } = require("fs") as typeof import("fs");

  it("no file declares its own setAuditContext", () => {
    // Six copies, three of them broken, is how this reached production.
    const files = execSync('git ls-files "src/*"')
      .toString()
      .trim()
      .split("\n")
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes("__tests__"));
    expect(files.length).toBeGreaterThanOrEqual(400);
    const offenders = files.filter((f) =>
      /function\s+setAuditContext\s*\(/.test(readFileSync(f, "utf8")),
    );
    expect(offenders).toEqual(["src/lib/services/audit-context.ts"]);
  });

  it("no file calls .catch directly on an rpc builder", () => {
    // Written procedurally rather than as one regex. The regex version used a
    // negative lookbehind and false-positived on the wrapped module itself,
    // which would have meant either a wrong assertion or an exemption for the
    // one file that is actually correct.
    const files = execSync('git ls-files "src/*"')
      .toString()
      .trim()
      .split("\n")
      .filter((f) => /\.(ts|tsx)$/.test(f) && !f.includes("__tests__"));

    /** Comments are prose. The rule is about code. */
    const stripComments = (s: string) =>
      s.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/^[ \t]*\/\/.*$/gm, " ");

    const offenders: string[] = [];
    for (const file of files) {
      // Without stripping, this file's own docblock — which shows the broken
      // form on purpose, to document it — reads as an offender.
      const src = stripComments(readFileSync(file, "utf8")).replace(
        /\s+/g,
        " ",
      );
      for (
        let i = src.indexOf(".rpc(");
        i !== -1;
        i = src.indexOf(".rpc(", i + 1)
      ) {
        const before = src.slice(Math.max(0, i - 40), i);
        if (before.includes("Promise.resolve(")) continue; // correctly wrapped
        const after = src.slice(i, i + 260);
        const stop = after.indexOf(";");
        const window = stop === -1 ? after : after.slice(0, stop);
        if (window.includes(".catch(")) {
          offenders.push(file);
          break;
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
