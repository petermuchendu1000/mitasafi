import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { sanitizeUUID } from "@/lib/security/sanitize";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createClient } from "@/lib/supabase/server";
import { tenantHomePath } from "@/lib/tenant/account-link";
import { readResidentBuildingNotices } from "@/lib/tenant/building-notices";
import {
  tenantHomeReturnPath,
  tenantHomeSelection,
} from "@/lib/tenant/home-navigation";
import { ResidentNoticeBoard } from "./ResidentNoticeBoard";

export const metadata: Metadata = {
  title: "Building notices | MitaSafi",
  robots: { index: false },
};

export default async function BuildingNoticesPage({
  params,
  searchParams,
}: {
  params: Promise<{ leaseId: string }>;
  searchParams?: Promise<{ before?: string | string[] }>;
}) {
  const selection = tenantHomeSelection({ lease: (await params).leaseId });
  if (!selection.leaseId) notFound();
  const noticeHref = `${tenantHomePath}/building-notices/${selection.leaseId}`;
  const before = (await searchParams)?.before;
  const beforeId =
    typeof before === "string" && before === before.trim()
      ? (sanitizeUUID(before) ?? undefined)
      : undefined;
  const returnHref = beforeId
    ? `${noticeHref}?${new URLSearchParams({ before: beforeId })}`
    : noticeHref;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(returnHref)}`);

  const result = await readResidentBuildingNotices(
    user.id,
    selection.leaseId,
    beforeId,
  );
  if (result.outcome === "not_available") notFound();

  const [{ data: profile }, unreadMessageCount] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
  ]);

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
      <ResidentNoticeBoard
        buildingName={result.outcome === "ok" ? result.buildingName : null}
        unitLabel={result.outcome === "ok" ? result.unitLabel : null}
        notices={result.outcome === "ok" ? result.notices : null}
        homeHref={tenantHomeReturnPath(selection)}
        noticeHref={noticeHref}
        beforeId={beforeId}
        nextNoticeId={result.outcome === "ok" ? result.nextNoticeId : null}
      />
    </CustomerDashboardShell>
  );
}
