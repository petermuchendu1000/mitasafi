import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { LeaseConversation } from "@/components/tenant/LeaseConversation";
import {
  leaseConversationHref,
  parseLeaseConversationCursor,
} from "@/components/tenant/lease-conversation-view";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createClient } from "@/lib/supabase/server";
import { tenantHomePath } from "@/lib/tenant/account-link";
import {
  tenantHomeReturnPath,
  tenantHomeSelection,
} from "@/lib/tenant/home-navigation";
import { readLeaseConversation } from "@/lib/tenant/lease-messages";
import { tenantRepairHref } from "@/lib/tenant/repairs";

export const metadata: Metadata = {
  title: "Landlord messages | MitaSafi",
  robots: { index: false },
};

const linkClass =
  "inline-flex min-h-11 w-fit items-center rounded-sm text-sm font-semibold text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700";

export default async function ResidentMessagesPage({
  params,
  searchParams,
}: {
  params: Promise<{ leaseId: string }>;
  searchParams?: Promise<{ before?: string | string[] }>;
}) {
  const selection = tenantHomeSelection({ lease: (await params).leaseId });
  if (!selection.leaseId) notFound();
  const leaseId = selection.leaseId;
  const conversationPath = `${tenantHomePath}/messages/${leaseId}`;
  const before =
    parseLeaseConversationCursor((await searchParams)?.before) ?? undefined;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    const destination = leaseConversationHref(conversationPath, before);
    redirect(`/login?redirectTo=${encodeURIComponent(destination)}`);
  }

  const result = await readLeaseConversation(user.id, leaseId, { before });
  if (
    result.outcome === "not_available" ||
    (result.outcome === "ok" &&
      (result.participant !== "resident" ||
        (!result.canSend && !result.hasMessages)))
  ) {
    notFound();
  }

  const [{ data: profile }, unreadMessageCount] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
  ]);
  const homeLabel =
    result.outcome === "ok"
      ? [result.buildingName, result.unitLabel && `Unit ${result.unitLabel}`]
          .filter(Boolean)
          .join(" · ")
      : "";

  return (
    <CustomerDashboardShell
      profile={{
        userId: user.id,
        name: profile?.full_name || user.email?.split("@")[0] || "You",
        email: profile?.email || user.email || "",
        avatarUrl: profile?.avatar_url ?? null,
        unreadMessageCount,
      }}
    >
      <div className="max-w-3xl space-y-5">
        <Link
          href={tenantHomeReturnPath(selection)}
          className={`${linkClass} gap-2`}
        >
          <ArrowLeft size={16} aria-hidden="true" /> Back to my home
        </Link>
        <header className="space-y-1">
          <h1 className="text-2xl font-bold text-gray-900">
            Landlord messages
          </h1>
          {homeLabel && (
            <p className="text-sm text-gray-600 [overflow-wrap:anywhere]">
              {homeLabel}
            </p>
          )}
        </header>

        {result.outcome === "ok" ? (
          <>
            {result.canSend && (
              <Link
                href={tenantRepairHref({ lease: leaseId })}
                className={linkClass}
              >
                Report or follow up on a repair
              </Link>
            )}
            <LeaseConversation
              leaseId={leaseId}
              participant="resident"
              canSend={result.canSend}
              hasMessages={result.hasMessages}
              messages={result.messages}
              nextMessageId={result.nextMessageId}
              conversationPath={conversationPath}
              showBackToLatest={Boolean(before)}
            />
          </>
        ) : (
          <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5">
            <p role="alert" className="text-sm font-medium text-gray-900">
              We couldn’t load landlord messages.
            </p>
            <form method="get" action={conversationPath} className="mt-2">
              {before && <input type="hidden" name="before" value={before} />}
              <button
                type="submit"
                className="inline-flex min-h-11 items-center rounded-lg border border-brand-700 px-4 text-sm font-semibold text-brand-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
              >
                Try again
              </button>
            </form>
          </div>
        )}
      </div>
    </CustomerDashboardShell>
  );
}
