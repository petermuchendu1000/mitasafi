"use client";

import { useActionState } from "react";
import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";
import { claimTenantHome, switchTenantClaimAccount } from "./actions";

const errors = {
  idle: "",
  format: "Enter the full 16-character invite code.",
  invalid:
    "We couldn’t link your home with that code. Check that the code is current and that you’re signed in with the email your landlord invited.",
  rate_limited:
    "There have been too many attempts. Wait a little and try again.",
  email_required:
    "This invite needs a verified email. Sign in using the email your landlord invited.",
  unavailable: "We couldn’t link your home right now. Try again in a moment.",
};

export function ClaimHomeForm({ email }: { email: string | null }) {
  const [state, submit, pending] = useActionState(claimTenantHome, {
    status: "idle",
  });
  const [switchError, switchAccount, switching] = useActionState(
    switchTenantClaimAccount,
    "",
  );

  if (state.status === "linked") {
    return (
      <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-5 sm:p-7">
        <div role="status" className="space-y-2">
          <CheckCircle2
            size={24}
            className="text-brand-700"
            aria-hidden="true"
          />
          <h1 className="text-2xl font-bold text-gray-900">Home linked</h1>
          <p className="text-sm leading-6 text-gray-600">
            Your lease and rent information are ready in My home.
          </p>
        </div>
        <Link
          href={state.href}
          prefetch={false}
          className="action-primary inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold sm:w-fit"
        >
          Open My home <ArrowRight size={17} aria-hidden="true" />
        </Link>
      </div>
    );
  }

  const error = errors[state.status];

  return (
    <div className="space-y-5 rounded-xl border border-gray-200 bg-white p-5 sm:p-7">
      <header className="space-y-2">
        <h1 className="text-2xl font-bold text-gray-900">Link your home</h1>
        <p className="text-sm leading-6 text-gray-600">
          Enter the code your landlord shared to see your lease and rent.
        </p>
      </header>
      <form action={submit} className="space-y-4">
        <div className="space-y-2">
          <label
            htmlFor="tenant-invite-code"
            className="block text-sm font-semibold text-gray-900"
          >
            Invite code
          </label>
          <input
            id="tenant-invite-code"
            name="code"
            type="text"
            required
            maxLength={64}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? "tenant-invite-error" : undefined}
            placeholder="XXXX-XXXX-XXXX-XXXX"
            className="min-h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-900 outline-none placeholder:text-gray-500 focus-visible:border-brand-700 focus-visible:ring-2 focus-visible:ring-brand-700/20"
          />
          {error && (
            <p
              id="tenant-invite-error"
              role="alert"
              className="text-sm leading-6 text-red-700"
            >
              {error}
            </p>
          )}
        </div>
        <button
          type="submit"
          disabled={pending || switching}
          className="action-primary inline-flex min-h-11 w-full items-center justify-center rounded-lg px-4 py-2.5 text-sm font-semibold disabled:opacity-60 sm:w-fit"
        >
          {pending ? "Linking…" : "Link my home"}
        </button>
      </form>
      <div className="space-y-1 border-t border-gray-200 pt-3 text-sm text-gray-600">
        {email && (
          <p>
            Signed in as{" "}
            <strong className="break-all font-semibold text-gray-900">
              {email}
            </strong>
          </p>
        )}
        <form action={switchAccount}>
          <button
            type="submit"
            disabled={pending || switching}
            className="min-h-11 text-left font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
          >
            {switching ? "Signing out…" : "Sign out to switch accounts"}
          </button>
        </form>
        {switchError && (
          <p role="alert" className="text-red-700">
            {switchError}
          </p>
        )}
      </div>
    </div>
  );
}
