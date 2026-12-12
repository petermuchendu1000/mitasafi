"use client";

import { ArrowRight, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useActionState, useEffect, useRef, useState } from "react";
import {
  claimPropertyTeamInvite,
  switchPropertyTeamClaimAccount,
} from "./actions";

const errors = {
  idle: "",
  format: "Paste the full 32-character invite code.",
  invalid:
    "This code couldn’t be accepted. Check that it’s still current and you’re using the phone number your landlord invited.",
  phone_required:
    "Sign in with the phone number your landlord invited, then try again.",
  unavailable: "We couldn’t check your code right now. Try again in a moment.",
};

const primaryAction =
  "action-primary inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60";

function ClaimSuccess({ href }: { href: string }) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);

  return (
    <section className="space-y-5">
      <div className="space-y-2">
        <CheckCircle2 size={25} className="text-brand-700" aria-hidden="true" />
        <h1
          ref={heading}
          tabIndex={-1}
          className="text-2xl font-bold tracking-tight text-gray-950 sm:text-3xl"
        >
          You’re on the team
        </h1>
        <p className="text-sm leading-6 text-gray-600">
          You can now open your team workspace.
        </p>
      </div>
      <Link href={href} prefetch={false} className={primaryAction}>
        Open team workspace <ArrowRight size={17} aria-hidden="true" />
      </Link>
    </section>
  );
}

function InviteCodeInput({
  error,
  invalid,
  busy,
}: {
  error: string;
  invalid: boolean;
  busy: boolean;
}) {
  const [code, setCode] = useState("");
  return (
    <div className="space-y-2">
      <label
        htmlFor="property-team-invite-code"
        className="block text-sm font-semibold text-gray-900"
      >
        Invite code
      </label>
      <input
        id="property-team-invite-code"
        name="code"
        type="text"
        required
        readOnly={busy}
        value={code}
        onChange={(event) => setCode(event.target.value)}
        maxLength={64}
        autoCapitalize="characters"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={invalid}
        aria-describedby={error ? "property-team-invite-error" : undefined}
        className="min-h-12 w-full rounded-lg border border-gray-300 bg-white px-3 text-base text-gray-950 outline-none focus-visible:border-brand-700 focus-visible:ring-2 focus-visible:ring-brand-700/20"
      />
      {error && (
        <p
          id="property-team-invite-error"
          role="alert"
          className="text-sm leading-6 text-red-700"
        >
          {error}
        </p>
      )}
    </div>
  );
}

export function TeamClaimForm({ phoneEnding }: { phoneEnding: string | null }) {
  const [state, submit, pending] = useActionState(claimPropertyTeamInvite, {
    status: "idle",
  });
  const [switchError, switchAccount, switching] = useActionState(
    switchPropertyTeamClaimAccount,
    "",
  );
  if (state.status === "linked") return <ClaimSuccess href={state.href} />;

  return (
    <section className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-bold tracking-tight text-gray-950 sm:text-3xl">
          Accept team invitation
        </h1>
        <p className="text-sm leading-6 text-gray-600">
          Enter the code your landlord shared to join their property team.
        </p>
      </div>
      <form action={submit} className="space-y-4">
        <InviteCodeInput
          error={errors[state.status]}
          invalid={state.status === "format" || state.status === "invalid"}
          busy={pending || switching}
        />
        <button
          type="submit"
          className={primaryAction}
          disabled={pending || switching}
        >
          {pending ? "Checking code…" : "Accept invitation"}
          {!pending && <ArrowRight size={17} aria-hidden="true" />}
        </button>
      </form>
      <div className="space-y-1 border-t border-gray-200 pt-4 text-sm text-gray-600">
        {phoneEnding ? (
          <p>
            Signed in with phone ending in{" "}
            <strong className="font-semibold text-gray-900">
              {phoneEnding}
            </strong>
          </p>
        ) : (
          <p>Use the phone number your landlord invited.</p>
        )}
        <form action={switchAccount}>
          <button
            type="submit"
            disabled={pending || switching}
            className="min-h-11 rounded-sm text-left font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700 disabled:opacity-60"
          >
            {switching ? "Signing out…" : "Sign in with a different phone"}
          </button>
        </form>
        {switchError && (
          <p role="alert" className="text-red-700">
            {switchError}
          </p>
        )}
      </div>
    </section>
  );
}
