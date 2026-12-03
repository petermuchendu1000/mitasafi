import { chatMediaLabel } from "@/lib/booking-chat";
import { createAdminClient } from "@/lib/supabase/admin";
import type { ConversationSummary } from "@/types/bookings";

type InboxScope =
  | { viewer: "customer"; userId: string }
  | { viewer: "provider"; userId: string; providerId: string };

export async function getBookingConversations(
  scope: InboxScope,
): Promise<ConversationSummary[] | null> {
  const admin = createAdminClient();
  const providerInbox = scope.viewer === "provider";
  const column = providerInbox ? "provider_id" : "customer_id";
  const ownerId = providerInbox ? scope.providerId : scope.userId;

  const { data: bookings, error: bookingsError } = await admin
    .from("bookings")
    .select(
      "id, customer_id, provider_id, service:services!service_id(name), provider:service_providers!bookings_provider_id_fkey(business_name)",
    )
    .eq(column, ownerId)
    .order("updated_at", { ascending: false })
    .order("id", { ascending: false })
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
    .select(
      "booking_id, message, attachment_mime, created_at, sender_id, is_read, booking:bookings!booking_id!inner(id)",
    )
    .in("booking_id", [...bookingById.keys()])
    .eq(`booking.${column}`, ownerId)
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
    const sentByViewer = message.sender_id === scope.userId;
    const unread = !sentByViewer && !message.is_read ? 1 : 0;
    const thread = threads.get(message.booking_id);
    if (thread) {
      thread.unreadCount += unread;
      continue;
    }

    const preview =
      message.message?.replace(/\s+/g, " ").trim() ||
      (message.attachment_mime ? chatMediaLabel(message.attachment_mime) : "");
    threads.set(message.booking_id, {
      bookingId: message.booking_id,
      otherPartyName: providerInbox
        ? "Customer"
        : booking.provider?.business_name?.trim() ||
          (booking.provider_id ? "Service provider" : "Provider pending"),
      serviceName: booking.service?.name?.trim() || "Home service",
      preview:
        preview.length > 180 ? preview.slice(0, 179).trimEnd() + "…" : preview,
      sentByViewer,
      lastMessageAt: message.created_at,
      unreadCount: unread,
    });
  }

  if (providerInbox && threads.size) {
    const customerIds = [
      ...new Set(
        bookings
          .filter((booking) => threads.has(booking.id))
          .map((booking) => booking.customer_id),
      ),
    ];
    const { data: profiles, error: profileError } = await admin
      .from("profiles_public")
      .select("id, full_name")
      .in("id", customerIds);
    if (profileError) {
      console.error(
        "[Booking inbox] Could not load customer names",
        profileError.message,
      );
    }
    const names = new Map(
      (profiles ?? []).map((profile) => [
        profile.id,
        profile.full_name?.trim(),
      ]),
    );
    for (const thread of threads.values()) {
      const customerId = bookingById.get(thread.bookingId)?.customer_id;
      if (customerId)
        thread.otherPartyName = names.get(customerId) || thread.otherPartyName;
    }
  }

  return [...threads.values()];
}
