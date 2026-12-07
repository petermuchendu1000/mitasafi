"use client";

import { useActionState, useState } from "react";
import { saveRentDelivery } from "./actions";
import {
  rentNoticeChannel,
  rentNoticeChannelLabels,
  type RentNoticeChannel,
} from "./model";
import styles from "./rent-updates.module.css";

export function DeliveryPreference({
  channel,
  availableChannels,
  paused,
}: {
  channel: RentNoticeChannel;
  availableChannels: RentNoticeChannel[];
  paused: boolean;
}) {
  const [state, submit, pending] = useActionState(saveRentDelivery, {});
  const [choice, setChoice] = useState<RentNoticeChannel | null>(null);
  const saved = state.savedChannel ?? channel;
  const selected =
    choice && availableChannels.includes(choice) ? choice : channel;
  const editable = availableChannels.length > 1 || paused;
  return (
    <div className={styles.preference}>
      <p className={styles.muted}>
        {paused
          ? "Your other delivery option is unavailable. Your updates still appear here."
          : editable
            ? "Updates always appear here. You can choose one more place to receive them."
            : "Your rent updates appear here in MitaSafi."}
      </p>
      {editable && (
        <form action={submit} className={styles.form}>
          <label htmlFor="rent-notice-channel">Deliver updates to</label>
          <div className={styles.fields}>
            <select
              id="rent-notice-channel"
              name="channel"
              value={selected}
              disabled={pending}
              onChange={(event) => {
                const next = rentNoticeChannel.safeParse(event.target.value);
                if (next.success) setChoice(next.data);
              }}
            >
              {availableChannels.map((option) => (
                <option value={option} key={option}>
                  {rentNoticeChannelLabels[option]}
                </option>
              ))}
            </select>
            <button
              type="submit"
              disabled={pending || (!paused && selected === saved)}
            >
              {pending ? "Saving…" : "Save preference"}
            </button>
          </div>
          {selected === "whatsapp" && (
            <p className={styles.muted}>
              WhatsApp sends upcoming rent reminders and receipts. Reply STOP
              any time to switch back to in-app updates.
            </p>
          )}
        </form>
      )}
      <div className={styles.feedback} aria-live="polite" aria-atomic="true">
        {state.error && <p className={styles.error}>{state.error}</p>}
        {state.savedChannel && !pending && selected === saved && (
          <p>Delivery preference saved.</p>
        )}
      </div>
    </div>
  );
}
