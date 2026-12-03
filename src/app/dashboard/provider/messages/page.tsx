import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { ConversationInbox } from "@/components/booking/ConversationInbox";
import styles from "@/components/booking/conversation-inbox.module.css";
import { homeFont } from "@/components/landing/home-font";
import { getCachedProviderId, getCachedUser } from "@/lib/cache/queries";
import { getBookingConversations } from "@/lib/services/booking-conversations";
import headerStyles from "../jobs/[id]/job-detail.module.css";

const inboxPath = "/dashboard/provider/messages";
const jobsPath = "/dashboard/provider/jobs";

export const metadata: Metadata = {
  title: "Messages | Provider dashboard | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function ProviderMessagesPage() {
  const { user, error: authError } = await getCachedUser();
  if (authError || !user)
    redirect(`/login?redirectTo=${encodeURIComponent(inboxPath)}`);

  const { providerId, error: providerError } = await getCachedProviderId();
  if (providerError || !providerId) redirect("/dashboard");

  const conversations = await getBookingConversations({
    viewer: "provider",
    userId: user.id,
    providerId,
  });

  return (
    <article
      className={`${homeFont.variable} ${headerStyles.page} ${styles.providerWrap}`}
      aria-labelledby="provider-inbox"
    >
      <header className={headerStyles.heading}>
        <Link href={jobsPath} className={headerStyles.back}>
          <ArrowLeft size={17} aria-hidden="true" /> Jobs
        </Link>
        <h1 id="provider-inbox">Messages</h1>
      </header>

      {!conversations ? (
        <section className={styles.empty}>
          <h2>Messages are unavailable</h2>
          <p>Try again to load your job conversations.</p>
          <a href={inboxPath} className={styles.textLink}>
            Reload messages
          </a>
        </section>
      ) : conversations.length === 0 ? (
        <section className={styles.empty}>
          <MessageCircle size={25} strokeWidth={1.6} aria-hidden="true" />
          <h2>No messages yet</h2>
          <p>Open a job to start a conversation with your customer.</p>
          <Link href={jobsPath} className={styles.textLink}>
            View my jobs
          </Link>
        </section>
      ) : (
        <ConversationInbox conversations={conversations} viewer="provider" />
      )}
    </article>
  );
}
