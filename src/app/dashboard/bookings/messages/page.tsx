import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { ConversationInbox } from "@/components/booking/ConversationInbox";
import styles from "@/components/booking/conversation-inbox.module.css";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { getBookingConversations } from "@/lib/services/booking-conversations";
import { createClient } from "@/lib/supabase/server";

const inboxPath = "/dashboard/bookings/messages";
const bookingsPath = "/dashboard/bookings";

export const metadata: Metadata = {
  title: "Booking messages | MitaSafi",
  robots: { index: false, follow: false },
};

export default async function CustomerMessagesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(inboxPath)}`);

  const conversations = await getBookingConversations({
    viewer: "customer",
    userId: user.id,
  });
  return (
    <div className={`${homeFont.variable} ${homeStyles.home}`}>
      <a href="#booking-inbox" className={homeStyles.skipLink}>
        Skip to messages
      </a>
      <HomeNavbar showBookings />
      <main id="booking-inbox" tabIndex={-1} className={styles.wrap}>
        <header className={styles.header}>
          <Link href={bookingsPath} className={styles.back}>
            <ArrowLeft size={17} aria-hidden="true" /> My bookings
          </Link>
          <h1>Booking messages</h1>
        </header>

        {!conversations ? (
          <section className={styles.empty}>
            <h2>Messages are unavailable</h2>
            <p>Try again to load your booking conversations.</p>
            <a href={inboxPath} className={styles.textLink}>
              Reload messages
            </a>
          </section>
        ) : conversations.length === 0 ? (
          <section className={styles.empty}>
            <MessageCircle size={25} strokeWidth={1.6} aria-hidden="true" />
            <h2>No messages yet</h2>
            <p>Open a booking to start a conversation with your provider.</p>
            <Link href={bookingsPath} className={styles.textLink}>
              View my bookings
            </Link>
          </section>
        ) : (
          <ConversationInbox conversations={conversations} viewer="customer" />
        )}
      </main>
    </div>
  );
}
