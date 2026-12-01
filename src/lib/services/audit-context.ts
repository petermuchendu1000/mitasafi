/**
 * The one setAuditContext.
 *
 * WHY THIS FILE EXISTS
 *
 * It was written six times, in six files, and the six had drifted into two
 * shapes that do NOT behave the same:
 *
 *   Promise.resolve(admin.rpc(...)).catch(...)   works
 *   admin.rpc(...).catch(...)                    throws TypeError
 *
 * A PostgREST builder is a thenable, not a Promise. On @supabase/postgrest-js
 * 2.89.0, `typeof builder.then` is "function" and `typeof builder.catch` is
 * "undefined", so calling .catch on it is a TypeError, not a no-op.
 *
 * Three copies had been wrapped and three had not, and because every caller
 * AWAITS this function the TypeError propagated and took the whole action
 * down. Observed on production:
 *
 *   [Quote] submitQuote unexpected error:
 *   TypeError: a.rpc(...).catch is not a function
 *
 * The broken set was submitQuote (provider sends a quote), fileDispute, and
 * initiatePayment — the M-Pesa money path. The working set was acceptBooking,
 * rejectBooking, confirmBookingAfterQuote, the customer quote action and
 * booking-lifecycle. Half the copies got the fix; half did not. That is the
 * failure duplication produces, and it is why this is now one function.
 *
 * WHAT IT DOES, AND WHAT IT DELIBERATELY DOES NOT
 *
 * It sets the two session variables the audit triggers read, so a row written
 * through the service-role client is attributed to the human who caused it
 * rather than to the service role.
 *
 * It swallows failures, as all six copies did. That is deliberate and is NOT a
 * change introduced here: the audit triggers fall back to defaults when the
 * settings are absent, and losing attribution is preferable to failing the
 * payment or the quote the caller was trying to make. The swallow is what the
 * broken copies were trying to express and could not.
 */

/**
 * The minimum shape this needs. Deliberately structural rather than the
 * concrete client type: the six call sites type `admin` variously as
 * `ReturnType<typeof createAdminClient>` and as `any`, and this has to accept
 * both without widening either.
 */
interface RpcCapable {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<unknown>;
}

export type AuditRole = "provider" | "customer" | "admin";

export async function setAuditContext(
  admin: RpcCapable,
  userId: string,
  role: AuditRole,
): Promise<void> {
  await Promise.all([
    // Promise.resolve is load-bearing. Without it this is a TypeError.
    Promise.resolve(
      admin.rpc("set_config", {
        setting: "app.current_user_id",
        value: userId,
      }),
    ).catch(() => undefined),
    Promise.resolve(
      admin.rpc("set_config", {
        setting: "app.current_user_role",
        value: role,
      }),
    ).catch(() => undefined),
  ]);
}
