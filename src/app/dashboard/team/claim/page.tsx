import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";
import {
  propertyTeamClaimPath,
  propertyTeamPath,
} from "@/lib/security/route-access";
import { createClient } from "@/lib/supabase/server";
import { TeamClaimForm } from "./team-claim-form";

export const metadata: Metadata = {
  title: "Accept team invitation | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function PropertyTeamClaimPage() {
  const supabase = await createClient();
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();
  if (error || !user) {
    redirect(`/login?redirectTo=${encodeURIComponent(propertyTeamClaimPath)}`);
  }

  const phone = user.phone_confirmed_at ? user.phone : undefined;
  const phoneEnding = phone?.match(/\d{4}$/)?.[0] ?? null;

  return (
    <div className="min-h-screen bg-white">
      <header className="border-b border-gray-200">
        <div className="mx-auto flex max-w-6xl items-center px-4 py-2 sm:px-6">
          <Link
            href="/"
            className="inline-flex min-h-11 items-center rounded-sm text-base font-bold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            MitaSafi
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-lg px-4 pb-10 pt-4 sm:px-6 sm:pt-10">
        <Link
          href={propertyTeamPath}
          prefetch={false}
          className="inline-flex min-h-11 items-center gap-2 rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
        >
          <ArrowLeft size={16} aria-hidden="true" /> Property team
        </Link>
        <div className="mt-4 sm:mt-6 sm:rounded-xl sm:border sm:border-gray-200 sm:p-7">
          <TeamClaimForm phoneEnding={phoneEnding} />
        </div>
      </main>
    </div>
  );
}
