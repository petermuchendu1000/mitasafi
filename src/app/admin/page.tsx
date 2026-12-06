import Link from "next/link";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";

export default async function AdminDashboardPage() {
  const { error: authError } = await requireAdmin();
  if (authError) return null;

  const { count, error } = await createAdminClient()
    .from("provider_verification_reviews")
    .select("provider_id", { count: "exact", head: true })
    .eq("status", "pending");

  return (
    <section aria-labelledby="admin-dashboard-title">
      <h1 id="admin-dashboard-title" className="mb-6 text-2xl font-semibold">
        Admin dashboard
      </h1>
      <Link
        href="/admin/verifications"
        className="block max-w-sm rounded-xl border border-gray-200 bg-white p-5 hover:border-brand-500 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600"
      >
        <span className="block font-semibold">Provider verification</span>
        <span className="mt-1 block text-sm text-gray-600">
          {error
            ? "Open the verification queue"
            : `${count ?? 0} awaiting review`}
        </span>
      </Link>
    </section>
  );
}
