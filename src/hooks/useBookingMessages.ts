"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { BookingMessage } from "@/types/bookings";

type MessagePage = { messages: BookingMessage[]; hasMore: boolean };

function mergeMessages(previous: BookingMessage[], incoming: BookingMessage[]) {
  const messages = new Map(previous.map((message) => [message.id, message]));
  for (const message of incoming) {
    const known = messages.get(message.id);
    messages.set(message.id, {
      ...message,
      is_read: message.is_read || !!known?.is_read,
      read_at: known?.read_at ?? message.read_at,
      delivered_at: known?.delivered_at ?? message.delivered_at,
    });
  }
  return [...messages.values()].sort(
    (a, b) =>
      (a.created_at || "").localeCompare(b.created_at || "") ||
      a.id.localeCompare(b.id),
  );
}

export function useBookingMessages(bookingId: string, currentUserId: string) {
  const router = useRouter();
  const url = `/api/services/jobs/${bookingId}/messages`;
  const [messages, setMessages] = useState<BookingMessage[]>([]);
  const [isLoading, setLoading] = useState(true);
  const [hasMore, setHasMore] = useState(false);
  const [isLoadingMore, setLoadingMore] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [isSending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const loaded = useRef(false);
  const sending = useRef(false);
  const fetching = useRef(false);
  const visible = useRef(new Set<string>());
  const pending = useRef(new Set<string>());
  const delivered = useRef(new Set<string>());
  const read = useRef(new Set<string>());
  const messagesRef = useRef(messages);

  const fetchPage = useCallback(
    async (before?: BookingMessage) => {
      const query = new URLSearchParams();
      if (before?.created_at) {
        query.set("before", before.created_at);
        query.set("beforeId", before.id);
      }
      const response = await fetch(`${url}?${query}`, { cache: "no-store" });
      if (!response.ok) throw new Error("Couldn’t load messages.");
      return (await response.json()) as MessagePage;
    },
    [url],
  );

  const sync = useCallback(async () => {
    if (fetching.current) return;
    fetching.current = true;
    try {
      const page = await fetchPage();
      setMessages((previous) => mergeMessages(previous, page.messages));
      if (!loaded.current) setHasMore(page.hasMore);
      setLoadError("");
      loaded.current = true;
    } catch {
      setLoadError("Couldn’t refresh messages.");
    } finally {
      fetching.current = false;
      setLoading(false);
    }
  }, [fetchPage]);

  useEffect(() => {
    const supabase = createClient();
    let refreshTimer: ReturnType<typeof setTimeout>;
    function queueRefresh() {
      clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => {
        void sync();
      }, 120);
    }
    const channel = supabase
      .channel(`booking-messages-${bookingId}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "booking_messages",
          filter: `booking_id=eq.${bookingId}`,
        },
        queueRefresh,
      )
      .subscribe((status) => {
        if (status === "SUBSCRIBED") queueRefresh();
      });
    queueRefresh();
    const poll = window.setInterval(() => {
      if (!document.hidden) void sync();
    }, 5000);
    window.addEventListener("online", queueRefresh);
    return () => {
      clearTimeout(refreshTimer);
      window.clearInterval(poll);
      window.removeEventListener("online", queueRefresh);
      void supabase.removeChannel(channel);
    };
  }, [bookingId, sync]);

  const acknowledge = useCallback(async () => {
    const received = messagesRef.current.filter(
      (message) =>
        message.sender_id !== currentUserId &&
        !message.is_read &&
        !pending.current.has(message.id),
    );
    const toRead =
      document.visibilityState === "visible" && document.hasFocus()
        ? received.filter(
            ({ id }) => visible.current.has(id) && !read.current.has(id),
          )
        : [];
    const readable = new Set(toRead.map(({ id }) => id));
    const toDeliver = received.filter(
      ({ id, delivered_at }) =>
        !readable.has(id) && !delivered_at && !delivered.current.has(id),
    );

    for (const [state, list] of [
      ["read", toRead],
      ["delivered", toDeliver],
    ] as const) {
      const ids = list
        .slice(0, 100)
        .filter(({ id }) => !pending.current.has(id))
        .map(({ id }) => id);
      if (!ids.length) continue;
      ids.forEach((id) => pending.current.add(id));
      try {
        const result = await fetch(url, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state, ids }),
        });
        if (result.ok) {
          ids.forEach((id) => {
            delivered.current.add(id);
            if (state === "read") read.current.add(id);
          });
          if (state === "read") router.refresh();
        }
      } catch {
        // The next refresh retries unacknowledged messages.
      } finally {
        ids.forEach((id) => pending.current.delete(id));
      }
    }
  }, [currentUserId, router, url]);

  useEffect(() => {
    messagesRef.current = messages;
    void acknowledge();
  }, [messages, acknowledge]);

  useEffect(() => {
    function resume() {
      if (!document.hidden) void sync();
      void acknowledge();
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("focus", resume);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
    };
  }, [sync, acknowledge]);

  const onVisible = useCallback(
    (id: string, isVisible: boolean) => {
      if (isVisible) visible.current.add(id);
      else visible.current.delete(id);
      if (isVisible) void acknowledge();
    },
    [acknowledge],
  );

  async function sendMessage(id: string, text: string, file: File | null) {
    if (sending.current) return false;
    sending.current = true;
    setSending(true);
    setSendError("");
    try {
      let body: FormData | string;
      if (file) {
        body = new FormData();
        body.set("id", id);
        body.set("message", text);
        body.set("file", file);
      } else {
        body = JSON.stringify({ id, message: text });
      }
      const response = await fetch(url, {
        method: "POST",
        headers: file ? undefined : { "Content-Type": "application/json" },
        body,
      });
      const result = await response.json();
      if (!response.ok) {
        setSendError(result.error || "Couldn’t send the message. Try again.");
        return false;
      }
      setMessages((previous) => mergeMessages(previous, [result.message]));
      return true;
    } catch {
      setSendError("Couldn’t send the message. Try again.");
      return false;
    } finally {
      sending.current = false;
      setSending(false);
    }
  }

  async function loadMore() {
    if (isLoadingMore || !hasMore || !messages[0]) return;
    setLoadingMore(true);
    try {
      const page = await fetchPage(messages[0]);
      setMessages((previous) => mergeMessages(previous, page.messages));
      setHasMore(page.hasMore);
      setLoadError("");
    } catch {
      setLoadError("Couldn’t load older messages.");
    } finally {
      setLoadingMore(false);
    }
  }

  return {
    messages,
    isLoading,
    hasMore,
    isLoadingMore,
    loadError,
    isSending,
    sendError,
    sendMessage,
    loadMore,
    sync,
    onVisible,
  };
}
