"use client";

import { MessageCircle } from "lucide-react";
import { canSendBookingMessage } from "@/lib/booking-chat";
import { useBookingMessages } from "@/hooks/useBookingMessages";
import type { BookingStatus } from "@/types/bookings";
import { ChatThread } from "./ChatThread";
import { MessageInput } from "./MessageInput";
import styles from "./booking-chat.module.css";

type Props = {
  bookingId: string;
  currentUserId: string;
  bookingStatus: BookingStatus;
  otherPartyName: string;
  hasRecipient: boolean;
};

export function BookingChat(props: Props) {
  return <BookingConversation key={props.bookingId} {...props} />;
}

function BookingConversation({
  bookingId,
  currentUserId,
  bookingStatus,
  otherPartyName,
  hasRecipient,
}: Props) {
  const chat = useBookingMessages(bookingId, currentUserId);
  const canSend = hasRecipient && canSendBookingMessage(bookingStatus);

  return (
    <div className={styles.chat}>
      <header className={styles.header}>
        <MessageCircle size={21} aria-hidden="true" />
        <div>
          <h3>{otherPartyName}</h3>
          <p>Booking chat</p>
        </div>
      </header>
      {chat.loadError && (
        <div className={styles.notice}>
          <p role="status">{chat.loadError}</p>
          <button type="button" onClick={chat.sync}>
            Refresh
          </button>
        </div>
      )}
      <ChatThread
        messages={chat.messages}
        currentUserId={currentUserId}
        isLoading={chat.isLoading}
        loadFailed={!!chat.loadError}
        hasMore={chat.hasMore}
        isLoadingMore={chat.isLoadingMore}
        onLoadMore={chat.loadMore}
        onVisible={chat.onVisible}
      />
      {canSend ? (
        <MessageInput
          onSend={chat.sendMessage}
          isSending={chat.isSending}
          error={chat.sendError}
        />
      ) : (
        <p className={styles.closed}>
          {hasRecipient
            ? "Messaging is closed for this booking."
            : "You can send messages once a provider is assigned."}
        </p>
      )}
    </div>
  );
}
