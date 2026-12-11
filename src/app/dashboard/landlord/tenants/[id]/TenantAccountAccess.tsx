"use client";

import { useActionState, useId, useState } from "react";
import { ChevronDown, Copy, KeyRound } from "lucide-react";
import { tenantClaimPath } from "@/lib/tenant/account-link";
import { manageTenantAccountAccess } from "./account-access-actions";
import type {
  TenantAccountAccess,
  TenantAccountActionState,
} from "./account-access-model";

const headingId = "account-access-heading";
const initialActionState: TenantAccountActionState = {};
const focus =
  "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600";
const primary = `action-primary inline-flex min-h-11 items-center justify-center rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50 ${focus}`;
const secondary = `inline-flex min-h-11 items-center justify-center gap-2 rounded-lg border border-gray-300 px-3 py-2 text-sm font-medium text-gray-800 hover:bg-gray-50 disabled:opacity-50 ${focus}`;
const textAction = `inline-flex min-h-11 items-center gap-2 rounded px-1 py-2 text-sm font-semibold text-brand-700 hover:underline disabled:opacity-50 ${focus}`;

function InviteForm({
  action,
  email,
  replacement,
  pending,
  error,
}: {
  action: (form: FormData) => void;
  email: string | null;
  replacement?: boolean;
  pending: boolean;
  error?: boolean;
}) {
  const id = useId();
  const [value, setValue] = useState(email ?? "");
  return (
    <form action={action} className="max-w-lg">
      <input type="hidden" name="operation" value="issue" />
      <label
        htmlFor={id}
        className="mb-1.5 block text-sm font-medium text-gray-900"
      >
        Tenant’s sign-in email
      </label>
      <div className="flex flex-col gap-2.5 sm:flex-row">
        <input
          id={id}
          name="recipient"
          type="email"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          value={value}
          onChange={(event) => setValue(event.target.value)}
          aria-invalid={error || undefined}
          aria-describedby={`${id}-hint${error ? " account-access-error" : ""}`}
          className={`min-h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 py-2 text-base text-gray-900 sm:text-sm ${focus}`}
        />
        <button type="submit" disabled={pending} className={primary}>
          {pending
            ? "Creating…"
            : replacement
              ? "Create new code"
              : "Create invite"}
        </button>
      </div>
      <p id={`${id}-hint`} className="mt-2 text-sm text-gray-600">
        {replacement
          ? "A new code cancels the previous one."
          : "Use the email they use to sign in to MitaSafi."}
      </p>
    </form>
  );
}

function InviteCode({ code }: { code: string }) {
  const [copyStatus, setCopyStatus] = useState("");
  async function copy(includeInstructions: boolean) {
    try {
      const claimUrl = new URL(tenantClaimPath, window.location.origin);
      const message = `Your landlord has invited you to My Home on MitaSafi. Sign in with the email you gave your landlord, then enter your invite code at ${claimUrl.href}\n\nInvite code: ${code}`;
      await navigator.clipboard.writeText(includeInstructions ? message : code);
      setCopyStatus(
        includeInstructions ? "Invite message copied." : "Code copied.",
      );
    } catch {
      setCopyStatus("Select the code and copy it manually.");
    }
  }
  return (
    <div className="space-y-3 rounded-lg border border-gray-200 p-3.5 sm:p-4">
      <p className="text-sm font-medium text-gray-700">Invite code</p>
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <code className="select-all break-all font-mono text-base font-semibold tracking-wide text-gray-950 sm:text-lg">
          {code}
        </code>
        <button type="button" className={secondary} onClick={() => copy(false)}>
          <Copy size={16} aria-hidden="true" /> Copy code
        </button>
      </div>
      <p className="text-sm text-gray-600">
        Share this code directly with the tenant. They enter it in My Home.
      </p>
      <div className="flex flex-wrap items-center gap-x-3">
        <button type="button" className={textAction} onClick={() => copy(true)}>
          Copy invite message
        </button>
        <span role="status" className="text-sm text-gray-600">
          {copyStatus}
        </span>
      </div>
    </div>
  );
}

const expiryFormat = new Intl.DateTimeFormat("en-KE", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "Africa/Nairobi",
});

export function TenantAccountAccessPanel({
  tenantId,
  contactEmail,
  initialAccess,
  inviteUnavailableReason,
}: {
  tenantId: string;
  contactEmail: string | null;
  initialAccess: TenantAccountAccess | null;
  inviteUnavailableReason: string | null;
}) {
  const [state, dispatch, pending] = useActionState(
    manageTenantAccountAccess.bind(null, tenantId),
    initialActionState,
  );
  const access = state.access ?? initialAccess;
  return (
    <section
      id="account-access"
      aria-labelledby={headingId}
      className="scroll-mt-24 space-y-4 rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <h2
          id={headingId}
          className="flex items-center gap-2 font-semibold text-gray-900"
        >
          <KeyRound size={18} aria-hidden="true" className="text-brand-700" />
          Account access
        </h2>
        {access?.status === "linked" && (
          <span className="text-sm font-medium text-brand-700">
            Account linked
          </span>
        )}
        {access?.status === "invited" && (
          <span className="text-sm font-medium text-gray-600">
            Invite pending
          </span>
        )}
      </div>
      {state.notice && (
        <p role="status" className="text-sm text-brand-800">
          {state.notice}
        </p>
      )}
      {state.error && (
        <p
          id="account-access-error"
          role="alert"
          className="text-sm text-red-700"
        >
          {state.error}
        </p>
      )}
      {!access && (
        <p className="text-sm text-gray-600">
          Account access couldn’t load. Refresh the page to try again.
        </p>
      )}
      {access?.status === "unlinked" && (
        <>
          <p className="text-sm text-gray-600">
            {inviteUnavailableReason ??
              "Invite the tenant to view their rent, lease and deposit in My Home."}
          </p>
          {!inviteUnavailableReason && (
            <InviteForm
              action={dispatch}
              email={contactEmail}
              pending={pending}
              error={state.emailError}
            />
          )}
        </>
      )}
      {access?.status === "invited" && (
        <>
          <div className="space-y-1 text-sm text-gray-600">
            <p>
              Invite for{" "}
              <span className="break-all font-medium text-gray-900">
                {access.invite_email}
              </span>
            </p>
            <p>
              Expires{" "}
              <time dateTime={access.expires_at}>
                {expiryFormat.format(new Date(access.expires_at))} EAT
              </time>
            </p>
          </div>
          {state.code ? (
            <InviteCode key={state.code} code={state.code} />
          ) : (
            <p className="text-sm text-gray-600">
              {inviteUnavailableReason ??
                "If you need to share it again, create a new code."}
            </p>
          )}
          <div className="space-y-2 border-t border-gray-100 pt-2">
            {!inviteUnavailableReason && (
              <details key={state.code ?? access.expires_at}>
                <summary
                  className={`${textAction} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
                >
                  Replace code <ChevronDown size={16} aria-hidden="true" />
                </summary>
                <InviteForm
                  action={dispatch}
                  email={state.code ? access.invite_email : contactEmail}
                  replacement
                  pending={pending}
                  error={state.emailError}
                />
              </details>
            )}
            <form action={dispatch}>
              <input type="hidden" name="operation" value="revoke" />
              <button type="submit" disabled={pending} className={secondary}>
                Cancel invite
              </button>
            </form>
          </div>
        </>
      )}
      {access?.status === "linked" && (
        <>
          <p className="text-sm text-gray-600">
            The tenant can view their rent, lease and deposit in My Home.
          </p>
          <details className="border-t border-gray-100 pt-1">
            <summary
              className={`${textAction} cursor-pointer list-none [&::-webkit-details-marker]:hidden`}
            >
              Unlink account <ChevronDown size={16} aria-hidden="true" />
            </summary>
            <form action={dispatch} className="space-y-3 pb-1">
              <input type="hidden" name="operation" value="unlink" />
              <input type="hidden" name="confirmation" value="unlink" />
              <p className="text-sm text-gray-600">
                The tenant will lose access to this tenancy in My Home.
              </p>
              <button
                type="submit"
                disabled={pending}
                className={`${secondary} border-red-200 text-red-700`}
              >
                {pending ? "Removing…" : "Remove access"}
              </button>
            </form>
          </details>
        </>
      )}
    </section>
  );
}
