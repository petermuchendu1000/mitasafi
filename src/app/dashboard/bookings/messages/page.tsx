import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft, MessageCircle } from "lucide-react";
import { HomeNavbar } from "@/components/landing/HomeNavbar";
import { homeFont } from "@/components/landing/home-font";
import homeStyles from "@/components/landing/HomePage.module.css";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import {
  ConversationInbox,
  type ConversationSummary,
} from "./ConversationInbox";
import styles from "./messages.module.css";

const inboxPath = "/dashboard/bookings/messages";
const bookingsPath = "/dashboard/bookings";

export const metadata: Metadata = {
  title: "Booking messages | MitaSafi",
  robots: { index: false, follow: false },
};

async function getCustomerConversations(
  userId: string,
): Promise<ConversationSummary[] | null> {
  const admin = createAdminClient();
  const { data: bookings, error: bookingsError } = await admin
    .from("bookings")
    .select(
      "id, service:services!service_id(name), provider:service_providers!bookings_provider_id_fkey(business_name), provider_id",
    )
    .eq("customer_id", userId)
    .order("updated_at", { ascending: false })
    .limit(50);

  if (bookingsError) {
    console.error(
      "[Booking inbox] Could not load bookings",
      bookingsError.message,
    );
    return null;
  }
  if (!bookings.length) return [];

  const bookingById = new Map(bookings.map((booking) => [booking.id, booking]));
  const { data: messages, error: messagesError } = await admin
    .from("booking_messages")
    .select("booking_id, message, created_at, sender_id, is_read")
    .in("booking_id", [...bookingById.keys()])
    .order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false })
    .limit(1000);

  if (messagesError) {
    console.error(
      "[Booking inbox] Could not load messages",
      messagesError.message,
    );
    return null;
  }

  const threads = new Map<string, ConversationSummary>();
  // Messages arrive newest first, so the first in each thread supplies the preview.
  for (const message of messages) {
    const booking = bookingById.get(message.booking_id);
    if (!booking) continue;
    const sentByCustomer = message.sender_id === userId;
    const unread = !sentByCustomer && !message.is_read ? 1 : 0;
    const thread = threads.get(message.booking_id);
    if (thread) {
      thread.unreadCount += unread;
    } else {
      const preview = message.message.replace(/\s+/g, " ").trim();
      threads.set(message.booking_id, {
        bookingId: message.booking_id,
        providerName:
          booking.provider?.business_name?.trim() ||
          (booking.provider_id ? "Service provider" : "Provider pending"),
        serviceName: booking.service?.name?.trim() || "Home service",
        preview:
          preview.length > 180
            ? preview.slice(0, 179).trimEnd() + "…"
            : preview,
        sentByCustomer,
        lastMessageAt: message.created_at,
        unreadCount: unread,
      });
    }
  }
  return [...threads.values()];
}

export default async function CustomerMessagesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?redirectTo=${encodeURIComponent(inboxPath)}`);

  const conversations = await getCustomerConversations(user.id);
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
          <ConversationInbox conversations={conversations} />
        )}
      </main>
    </div>
  );
}
