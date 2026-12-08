import type { Metadata } from "next";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowRight,
  Bell,
  CalendarDays,
  ReceiptText,
} from "lucide-react";
import { redirect } from "next/navigation";
import { CustomerDashboardShell } from "@/components/dashboard/services";
import { homeFont } from "@/components/landing/home-font";
import { enabledRentNoticeChannels } from "@/lib/notifications/rent-provider";
import { getCustomerUnreadMessageCount } from "@/lib/services/dashboard";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  formatRentAmount,
  formatRentDate,
  formatRentMonth,
} from "../rent-display";
import { DeliveryPreference } from "./DeliveryPreference";
import {
  rentNoticeChannel,
  rentNotices,
  rentUpdatesPath,
  type RentNotice,
} from "./model";
import styles from "./rent-updates.module.css";

export const metadata: Metadata = {
  title: "Rent updates | MitaSafi",
  robots: { index: false },
};
export const dynamic = "force-dynamic";

const titleByKind = {
  due_soon: "Rent due soon",
  due_today: "Rent due today",
  overdue: "Rent overdue",
  receipt: "Payment received",
};

const planTitleByKind = {
  due_soon: "Rent installment due soon",
  due_today: "Rent installment due today",
  overdue: "Rent installment overdue",
};

async function readNoticeHistory(actorId: string) {
  try {
    const result = await createAdminClient().rpc("get_my_rent_notices", {
      p_actor_id: actorId,
    });
    const parsed = rentNotices.safeParse(result.data);
    return result.error || !parsed.success ? null : parsed.data;
  } catch {
    return null;
  }
}

function NoticeRow({ notice }: { notice: RentNotice }) {
  const receipt = notice.kind === "receipt";
  const plan = notice.kind !== "receipt" && notice.payment_plan;
  const Icon = receipt ? ReceiptText : CalendarDays;
  return (
    <li className={styles.notice}>
      <Icon size={19} aria-hidden="true" className={styles.icon} />
      <div className={styles.noticeBody}>
        <h3>
          {notice.kind !== "receipt" && plan
            ? planTitleByKind[notice.kind]
            : titleByKind[notice.kind]}
        </h3>
        <p className={styles.muted}>
          {formatRentMonth(notice.month)} rent
          {notice.unit_label && ` · Unit ${notice.unit_label}`}
        </p>
        {!receipt && notice.due_on && (
          <p className={styles.muted}>
            Due{" "}
            <time dateTime={notice.due_on}>
              {formatRentDate(notice.due_on)}
            </time>
          </p>
        )}
        {receipt && notice.attempt_id && (
          <a
            className={styles.link}
            href={`/api/payments/rent/receipts/${notice.attempt_id}`}
          >
            View receipt <ArrowRight aria-hidden="true" size={14} />
            <span className="sr-only">
              {" "}
              for {formatRentMonth(notice.month)} rent
              {notice.unit_label && `, unit ${notice.unit_label}`}
            </span>
          </a>
        )}
        {plan && (
          <Link className={styles.link} href="/dashboard/rent/payment-plans">
            View payment plan <ArrowRight aria-hidden="true" size={14} />
          </Link>
        )}
      </div>
      <div className={styles.noticeAmounts}>
        <strong>{formatRentAmount(notice.amount, notice.currency)}</strong>
        <time className={styles.muted} dateTime={notice.created_at}>
          Posted {formatRentDate(notice.created_at)}
        </time>
      </div>
    </li>
  );
}

export default async function RentUpdatesPage() {
  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(rentUpdatesPath)}`);

  const [{ data: profile }, unreadMessageCount, updates] = await Promise.all([
    supabase
      .from("profiles")
      .select("full_name,email,avatar_url")
      .eq("id", user.id)
      .maybeSingle(),
    getCustomerUnreadMessageCount(user.id),
    readNoticeHistory(user.id),
  ]);
  const shell = {
    userId: user.id,
    name: profile?.full_name || user.email?.split("@")[0] || "You",
    email: profile?.email || user.email || "",
    avatarUrl: profile?.avatar_url ?? null,
    unreadMessageCount,
  };
  const configured = enabledRentNoticeChannels();
  const availableChannels = rentNoticeChannel.options.filter(
    (channel) =>
      channel === "in_app" ||
      (configured.includes(channel) &&
        updates?.available_channels.includes(channel)),
  );
  const paused = Boolean(
    updates && !availableChannels.includes(updates.channel),
  );

  return (
    <CustomerDashboardShell profile={shell}>
      <article className={`${homeFont.variable} ${styles.page}`}>
        <header className={styles.heading}>
          <Link href="/dashboard/rent" className={styles.link}>
            <ArrowLeft aria-hidden="true" size={16} /> My home
          </Link>
          <h1>Rent updates</h1>
        </header>
        {!updates ? (
          <section
            className={styles.panel}
            aria-labelledby="rent-updates-error"
          >
            <h2 id="rent-updates-error">Couldn’t load your updates</h2>
            <a href={rentUpdatesPath} className={styles.link}>
              Try again
            </a>
          </section>
        ) : (
          <>
            <section className={styles.panel} aria-labelledby="rent-delivery">
              <h2 id="rent-delivery">Delivery preference</h2>
              <DeliveryPreference
                channel={paused ? "in_app" : updates.channel}
                availableChannels={availableChannels}
                paused={paused}
              />
            </section>
            <section
              className={styles.panel}
              aria-labelledby="rent-notice-history"
            >
              <div className={styles.sectionHeading}>
                <div>
                  <h2 id="rent-notice-history">Recent updates</h2>
                  {updates.notices.some(({ kind }) => kind !== "receipt") && (
                    <p className={styles.muted}>
                      Reminders show the balance when they were posted.
                    </p>
                  )}
                </div>
                {updates.notices.some(({ kind }) => kind !== "receipt") && (
                  <Link href="/dashboard/rent" className={styles.link}>
                    View current rent{" "}
                    <ArrowRight aria-hidden="true" size={14} />
                  </Link>
                )}
              </div>
              {updates.notices.length ? (
                <ul className={styles.list}>
                  {updates.notices.map((notice) => (
                    <NoticeRow key={notice.id} notice={notice} />
                  ))}
                </ul>
              ) : (
                <div className={styles.empty}>
                  <Bell size={21} className={styles.icon} aria-hidden="true" />
                  <p>
                    No rent updates yet. Rent reminders and payment
                    confirmations will appear here.
                  </p>
                </div>
              )}
            </section>
          </>
        )}
      </article>
    </CustomerDashboardShell>
  );
}
