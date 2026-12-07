import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { z } from "zod";
import { getCachedRoles, getCachedUser } from "@/lib/cache/queries";
import { hasRole } from "@/lib/identity/roles";
import { enabledRentNoticeChannels } from "@/lib/notifications/rent-provider";
import { createAdminClient } from "@/lib/supabase/admin";

export const metadata: Metadata = {
  title: "Rent notice delivery | MitaSafi",
  robots: { index: false },
};

const path = "/dashboard/landlord/rent/updates";
const count = z.number().int().nonnegative();
const report = z.object({
  updates: count,
  channels: z
    .array(
      z.object({
        channel: z.enum(["email", "sms", "whatsapp"]),
        pending: count,
        accepted: count,
        delivered: count,
        unsuccessful: count,
        unknown: count,
        skipped: count,
      }),
    )
    .max(3),
});

const channels = { email: "Email", sms: "SMS", whatsapp: "WhatsApp" } as const;

export default async function LandlordRentNoticeDelivery() {
  const [{ user, error }, { roles, error: roleError }] = await Promise.all([
    getCachedUser(),
    getCachedRoles(),
  ]);
  if (error || !user) redirect(`/login?redirectTo=${encodeURIComponent(path)}`);
  if (roleError || !hasRole(roles, "landlord")) redirect("/dashboard");

  const result = await (async () => {
    try {
      const response = await createAdminClient()
        .rpc("get_landlord_rent_notice_delivery", {
          p_actor_id: user.id,
        })
        .abortSignal(AbortSignal.timeout(7_000));
      return response.error ? null : report.safeParse(response.data);
    } catch {
      return null;
    }
  })();

  const liveChannels = enabledRentNoticeChannels();
  const data = result?.success ? result.data : null;
  return (
    <article className="mx-auto grid w-full max-w-4xl gap-5 pb-10">
      <header>
        <Link
          href="/dashboard/landlord/rent"
          className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-brand-700"
        >
          <ArrowLeft aria-hidden="true" size={16} /> Rent overview
        </Link>
        <h1 className="text-3xl font-bold tracking-tight text-gray-900">
          Rent notice delivery
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-gray-600">
          Reminders and payment receipts over the last 30 days.
        </p>
      </header>

      {!data ? (
        <p
          role="status"
          className="rounded-xl border border-gray-200 p-4 text-sm"
        >
          Couldn’t load delivery activity.{" "}
          <Link
            href={path}
            className="inline-flex min-h-11 items-center font-semibold text-brand-700"
          >
            Try again
          </Link>
        </p>
      ) : (
        <>
          <section
            className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
            aria-labelledby="in-app-rent-updates"
          >
            <h2
              id="in-app-rent-updates"
              className="text-sm font-semibold text-gray-700"
            >
              In-app updates created
            </h2>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-gray-900">
              {data.updates.toLocaleString("en-KE")}
            </p>
          </section>
          <section
            aria-labelledby="external-rent-delivery"
            className="grid gap-3"
          >
            <div>
              <h2
                id="external-rent-delivery"
                className="text-base font-semibold text-gray-900"
              >
                External delivery
              </h2>
              <p className="mt-1 text-sm text-gray-600">
                Tenants choose a verified channel. Provider acceptance means the
                message was handed off.
              </p>
            </div>
            <ul className="grid gap-3 sm:grid-cols-3">
              {(Object.keys(channels) as (keyof typeof channels)[]).map(
                (channel) => {
                  const status = data.channels.find(
                    (item) => item.channel === channel,
                  );
                  return (
                    <li
                      key={channel}
                      className="min-w-0 rounded-xl border border-gray-200 bg-white p-4"
                    >
                      <h3 className="text-base font-semibold text-gray-900">
                        {channels[channel]}
                      </h3>
                      <p className="mt-1 text-xs text-gray-600">
                        {liveChannels.includes(channel)
                          ? "Available for opt-in"
                          : "Off for new messages"}
                      </p>
                      {status ? (
                        <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 border-t border-gray-100 pt-3 text-sm">
                          <dt className="text-gray-600">In progress</dt>
                          <dd className="font-semibold tabular-nums">
                            {status.pending}
                          </dd>
                          <dt className="text-gray-600">Accepted</dt>
                          <dd className="font-semibold tabular-nums">
                            {status.accepted}
                          </dd>
                          <dt className="text-gray-600">Delivered</dt>
                          <dd className="font-semibold tabular-nums">
                            {status.delivered}
                          </dd>
                          <dt className="text-gray-600">Undeliverable</dt>
                          <dd className="font-semibold tabular-nums">
                            {status.unsuccessful}
                          </dd>
                          <dt className="text-gray-600">Unconfirmed</dt>
                          <dd className="font-semibold tabular-nums">
                            {status.unknown}
                          </dd>
                          <dt className="text-gray-600">Skipped</dt>
                          <dd className="font-semibold tabular-nums">
                            {status.skipped}
                          </dd>
                        </dl>
                      ) : (
                        <p className="mt-3 text-sm text-gray-600">
                          No external activity yet.
                        </p>
                      )}
                    </li>
                  );
                },
              )}
            </ul>
          </section>
        </>
      )}
    </article>
  );
}
