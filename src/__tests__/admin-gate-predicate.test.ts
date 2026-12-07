/**
 * @jest-environment node
 */

/**
 * The admin gate's own predicate.
 *
 * WHY THIS FILE EXISTS, WHEN 16 OTHERS ALREADY TOUCH requireAdmin
 *
 * Because all 16 of them MOCK it. Every admin caller is tested against a fake
 * gate that denies on command, and identity-roles.test.ts asserts only that
 * "only require-admin.ts defines requireAdmin" -- that the function exists in
 * one place, not that it refuses anybody. The gate itself was asserted by
 * nothing.
 *
 * That matters more here than it would anywhere else. The database has no admin
 * boundary: every admin-only table grants its policies to service_role alone,
 * admin work runs through server code holding that key, and src/proxy.ts
 * deliberately exempts admin paths from its own role check
 * (`isProtected && user && !isAdminRoute(pathname)`). So this one function is
 * the entire authorization decision for the admin surface -- reconciling
 * payments, approving provider payouts, refund review, dispute rulings,
 * verification approval.
 *
 * Found by mutation testing: changing
 *
 *   if (!hasRole(roles, "admin")) {
 * to
 *   if (false) {
 *
 * left the entire suite green -- 2521 of 2521 tests passed while every
 * signed-in user held the admin surface.
 *
 * THE INVARIANT: requireAdmin returns a userId only for a caller holding an
 * ACTIVE admin row. Everyone else gets `userId: null` and an explanation, and
 * an outage is reported as an outage rather than as a denial.
 *
 * WHAT IS MOCKED, AND WHY ONLY THAT
 *
 * Authentication (getCachedUser) and the database handle (createAdminClient)
 * are faked, because they are I/O. The roles module is NOT mocked: the real
 * readActiveRoles runs against a fake query builder and the real hasRole makes
 * the decision. The predicate under test is genuinely executed. Mocking
 * @/lib/identity/roles here would recreate exactly the hole this file closes.
 */

import { requireAdmin } from "@/lib/identity/require-admin";
import { getCachedUser } from "@/lib/cache/queries";
import { createAdminClient } from "@/lib/supabase/admin";

// react's cache() memoises per request, which would make the second call in
// this file return the first call's answer. Passthrough keeps one module
// registry (isolateModules would hand each case fresh, unreachable mock
// instances) and memoisation is not part of the predicate being tested.
jest.mock("react", () => ({
  ...jest.requireActual("react"),
  cache: (fn: unknown) => fn,
}));

jest.mock("@/lib/cache/queries", () => ({ getCachedUser: jest.fn() }));
jest.mock("@/lib/supabase/admin", () => ({ createAdminClient: jest.fn() }));

const mockGetCachedUser = getCachedUser as jest.MockedFunction<
  () => Promise<{ user: { id: string } | null; error: unknown }>
>;
const mockCreateAdminClient = createAdminClient as jest.MockedFunction<
  () => unknown
>;

type RoleRow = { role: string; is_verified: boolean | null };

/**
 * A query builder that records how it was filtered and resolves to `result`.
 * Thenable, because readActiveRoles awaits the end of the chain.
 */
function fakeRolesClient(result: {
  data: RoleRow[] | null;
  error: { message: string } | null;
}) {
  const eqCalls: Array<[string, unknown]> = [];
  const selects: string[] = [];
  const tables: string[] = [];
  const chain = {
    from: (table: string) => {
      tables.push(table);
      return chain;
    },
    select: (cols: string) => {
      selects.push(cols);
      return chain;
    },
    eq: (column: string, value: unknown) => {
      eqCalls.push([column, value]);
      return chain;
    },
    then: (resolve: (v: unknown) => void) => resolve(result),
  };
  return { chain, eqCalls, selects, tables };
}

function signedInAs(userId: string) {
  mockGetCachedUser.mockResolvedValue({ user: { id: userId }, error: null });
}

function rolesAre(rows: RoleRow[]) {
  const fake = fakeRolesClient({ data: rows, error: null });
  mockCreateAdminClient.mockReturnValue(fake.chain);
  return fake;
}

beforeEach(() => {
  jest.clearAllMocks();
});

describe("requireAdmin denies everyone who is not an active admin", () => {
  it("DENIES a signed-in user holding no admin role", async () => {
    // The mutation target. If this passes, every signed-in account owns the
    // admin surface.
    signedInAs("user-1");
    rolesAre([{ role: "customer", is_verified: true }]);

    await expect(requireAdmin()).resolves.toEqual({
      userId: null,
      error: "Admin access required.",
    });
  });

  it("DENIES a signed-in user with no roles at all", async () => {
    signedInAs("user-2");
    rolesAre([]);

    await expect(requireAdmin()).resolves.toEqual({
      userId: null,
      error: "Admin access required.",
    });
  });

  it("DENIES a provider, however verified", async () => {
    // Verification is not authority. hasVerifiedRole exists for approval;
    // admin is a separate axis and must not be reachable through it.
    signedInAs("user-3");
    rolesAre([
      { role: "provider", is_verified: true },
      { role: "landlord", is_verified: true },
    ]);

    await expect(requireAdmin()).resolves.toEqual({
      userId: null,
      error: "Admin access required.",
    });
  });

  it("DENIES a caller who is not signed in", async () => {
    mockGetCachedUser.mockResolvedValue({ user: null, error: null });

    await expect(requireAdmin()).resolves.toEqual({
      userId: null,
      error: "Authentication required.",
    });
  });

  it("DENIES when authentication itself errored, without reading roles", async () => {
    mockGetCachedUser.mockResolvedValue({
      user: null,
      error: { message: "jwt expired" },
    });

    await expect(requireAdmin()).resolves.toEqual({
      userId: null,
      error: "Authentication required.",
    });
    expect(mockCreateAdminClient).not.toHaveBeenCalled();
  });

  it("never returns a userId on any denial path", async () => {
    // Stated as a property: the discriminated union must hold, because callers
    // read `error` and then use `userId` without a second assertion.
    const denials: Array<() => void> = [
      () => {
        signedInAs("a");
        rolesAre([{ role: "customer", is_verified: false }]);
      },
      () => {
        signedInAs("b");
        rolesAre([]);
      },
      () => mockGetCachedUser.mockResolvedValue({ user: null, error: null }),
    ];
    for (const arrange of denials) {
      jest.clearAllMocks();
      arrange();
      const result = await requireAdmin();
      expect(result.error).not.toBeNull();
      expect(result.userId).toBeNull();
    }
  });
});

describe("requireAdmin admits a genuine admin", () => {
  it("returns the caller's id and a null error", async () => {
    signedInAs("admin-1");
    rolesAre([{ role: "admin", is_verified: true }]);

    await expect(requireAdmin()).resolves.toEqual({
      userId: "admin-1",
      error: null,
    });
  });

  it("admits an admin whose row is not marked verified", async () => {
    // is_active is the gate, matching get_user_roles() and user_has_role() in
    // the database, which both ignore is_verified. A gate that also demanded
    // approval would lock out admins the database considers active.
    signedInAs("admin-2");
    rolesAre([{ role: "admin", is_verified: false }]);

    await expect(requireAdmin()).resolves.toEqual({
      userId: "admin-2",
      error: null,
    });
  });

  it("admits an admin who holds other roles too", async () => {
    signedInAs("admin-3");
    rolesAre([
      { role: "customer", is_verified: true },
      { role: "admin", is_verified: true },
    ]);

    await expect(requireAdmin()).resolves.toEqual({
      userId: "admin-3",
      error: null,
    });
  });
});

describe("requireAdmin distinguishes an outage from a denial", () => {
  // The gate logs the outage on purpose. Silenced so a passing run stays
  // readable, and restored so a real unexpected error elsewhere still shows.
  let errorSpy: jest.SpyInstance;
  beforeEach(() => {
    errorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    errorSpy.mockRestore();
  });

  it("reports a failed role read as a failure, not as 'not an admin'", async () => {
    // Collapsing these would hide a broken database behind a permissions
    // message, which is the harder failure to notice.
    signedInAs("user-4");
    const fake = fakeRolesClient({
      data: null,
      error: { message: "connection terminated" },
    });
    mockCreateAdminClient.mockReturnValue(fake.chain);

    await expect(requireAdmin()).resolves.toEqual({
      userId: null,
      error: "Failed to verify permissions.",
    });
  });

  it("does not admit anyone when the role read fails", async () => {
    signedInAs("user-5");
    const fake = fakeRolesClient({
      data: null,
      error: { message: "timeout" },
    });
    mockCreateAdminClient.mockReturnValue(fake.chain);

    const result = await requireAdmin();
    expect(result.userId).toBeNull();
  });
});

describe("requireAdmin reads the right rows", () => {
  it("filters on the caller's own id AND is_active", async () => {
    // Without is_active, a revoked admin stays an admin: revoke_admin_role
    // takes the role away by setting is_active = false and deliberately leaves
    // the row in place for history.
    signedInAs("admin-6");
    const fake = rolesAre([{ role: "admin", is_verified: true }]);

    await requireAdmin();

    expect(fake.tables).toContain("user_roles");
    expect(fake.eqCalls).toEqual(
      expect.arrayContaining([
        ["user_id", "admin-6"],
        ["is_active", true],
      ]),
    );
  });

  it("reads roles for the authenticated user, never an id it was handed", async () => {
    signedInAs("admin-7");
    const fake = rolesAre([{ role: "admin", is_verified: true }]);

    await requireAdmin();

    const userIdFilters = fake.eqCalls.filter(([col]) => col === "user_id");
    expect(userIdFilters).toEqual([["user_id", "admin-7"]]);
  });
});
