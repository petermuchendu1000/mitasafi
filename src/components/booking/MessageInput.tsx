"use client";

import { useEffect, useRef, useState } from "react";
import { Paperclip, Send, Smile, X } from "lucide-react";
import {
  chatMediaError,
  CHAT_MEDIA_ACCEPT,
  CHAT_TEXT_LIMIT,
} from "@/lib/booking-chat";
import styles from "./booking-chat.module.css";

const emojis = [
  ["🙂", "Slight smile"],
  ["😊", "Smile"],
  ["👍", "Thumbs up"],
  ["🙏", "Thank you"],
  ["❤️", "Heart"],
  ["👋", "Wave"],
  ["😂", "Laugh"],
  ["🎉", "Celebrate"],
  ["✅", "Check mark"],
  ["📍", "Location"],
  ["🛠️", "Tools"],
  ["🏠", "Home"],
];

export function MessageInput({
  onSend,
  isSending,
  error,
}: {
  onSend: (id: string, text: string, file: File | null) => Promise<boolean>;
  isSending: boolean;
  error: string;
}) {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState("");
  const [fileError, setFileError] = useState("");
  const [showEmojis, setShowEmojis] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const emojiButton = useRef<HTMLButtonElement>(null);
  const draftId = useRef<string | null>(null);

  useEffect(() => {
    if (preview) return () => URL.revokeObjectURL(preview);
  }, [preview]);

  useEffect(() => {
    const element = input.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight + 2, 120)}px`;
  }, [text]);

  function updateText(value: string) {
    draftId.current = null;
    setText(value.slice(0, CHAT_TEXT_LIMIT));
  }

  function updateFile(value: File | null) {
    const fault = value ? chatMediaError(value) : null;
    setFileError(fault ?? "");
    if (fault) return;
    draftId.current = null;
    setFile(value);
    setPreview(value ? URL.createObjectURL(value) : "");
  }

  function insert(emoji: string) {
    const start = input.current?.selectionStart ?? text.length;
    const end = input.current?.selectionEnd ?? start;
    updateText(text.slice(0, start) + emoji + text.slice(end));
    setShowEmojis(false);
    input.current?.focus();
    requestAnimationFrame(() =>
      input.current?.setSelectionRange(
        start + emoji.length,
        start + emoji.length,
      ),
    );
  }

  const canSend = !isSending && (!!text.trim() || !!file);
  async function send() {
    if (!canSend) return;
    draftId.current ??= crypto.randomUUID();
    setShowEmojis(false);
    if (await onSend(draftId.current, text, file)) {
      updateText("");
      updateFile(null);
    }
  }

  return (
    <form
      className={styles.composer}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      {file && (
        <div className={styles.preview}>
          {preview &&
            (file.type.startsWith("video/") ? (
              <video
                src={preview}
                aria-label="Video preview"
                preload="metadata"
              />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element -- local file preview
              <img src={preview} alt="" />
            ))}
          <span>{file.name}</span>
          <button
            type="button"
            aria-label="Remove attachment"
            disabled={isSending}
            onClick={() => updateFile(null)}
          >
            <X size={19} aria-hidden="true" />
          </button>
        </div>
      )}
      {(fileError || error) && (
        <p className={styles.error} role="alert">
          {fileError || error}
        </p>
      )}
      {showEmojis && (
        <div
          className={styles.emojis}
          role="group"
          aria-label="Emoji picker"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setShowEmojis(false);
              emojiButton.current?.focus();
            }
          }}
        >
          {emojis.map(([emoji, label]) => (
            <button
              key={emoji}
              type="button"
              aria-label={label}
              onClick={() => insert(emoji)}
            >
              {emoji}
            </button>
          ))}
        </div>
      )}
      <div className={styles.controls}>
        <input
          type="file"
          hidden
          ref={picker}
          accept={CHAT_MEDIA_ACCEPT}
          onChange={(event) => {
            updateFile(event.currentTarget.files?.[0] ?? null);
            event.currentTarget.value = "";
          }}
        />
        <button
          type="button"
          aria-label="Attach a photo or video"
          disabled={isSending}
          onClick={() => picker.current?.click()}
        >
          <Paperclip size={20} aria-hidden="true" />
        </button>
        <button
          type="button"
          ref={emojiButton}
          aria-label="Add emoji"
          aria-expanded={showEmojis}
          disabled={isSending}
          onClick={() => setShowEmojis((open) => !open)}
        >
          <Smile size={20} aria-hidden="true" />
        </button>
        <textarea
          rows={1}
          ref={input}
          value={text}
          onChange={(event) => updateText(event.target.value)}
          maxLength={CHAT_TEXT_LIMIT}
          readOnly={isSending}
          aria-label="Message"
          placeholder="Message…"
          onKeyDown={(event) => {
            if (event.key === "Escape" && showEmojis) setShowEmojis(false);
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void send();
            }
          }}
        />
        <button
          type="submit"
          className={styles.send}
          disabled={!canSend}
          aria-label={isSending ? "Sending message" : "Send message"}
        >
          <Send size={18} aria-hidden="true" />
        </button>
      </div>
      {isSending && (
        <p className={styles.sending} role="status">
          {file ? "Uploading attachment…" : "Sending…"}
        </p>
      )}
    </form>
  );
}
