"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { changeWeeklyLaundryPause } from "./actions";
import styles from "./weekly-laundry.module.css";

export function WeeklyLaundryControls({ seriesId, paused }: { seriesId: string; paused: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const response = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (feedback) response.current?.focus();
  }, [feedback]);

  function changePause() {
    startTransition(async () => {
      try {
        const result = await changeWeeklyLaundryPause(seriesId, !paused);
        switch (result) {
          case "paused":
            setFeedback({ ok: true, message: "Future requests paused." });
            router.refresh();
            return;
          case "resumed":
            setFeedback({ ok: true, message: "Future requests resumed." });
            router.refresh();
            return;
          case "finished":
            setFeedback({ ok: true, message: "There are no future visits left in this series." });
            router.refresh();
            return;
          case "not_found":
            setFeedback({ ok: false, message: "This weekly laundry series is unavailable." });
            return;
          case "signed_out":
            setFeedback({ ok: false, message: "Sign in again to change this series." });
            return;
        }
      } catch {
        // The same desired change is safe to retry.
      }
      setFeedback({ ok: false, message: "We couldn’t confirm the change. Try again." });
    });
  }

  return (
    <div className={styles.control} aria-busy={pending}>
      <button type="button" className={styles.changeButton} onClick={changePause} disabled={pending}>
        {pending ? (paused ? "Resuming…" : "Pausing…") : (paused ? "Resume future requests" : "Pause future requests")}
      </button>
      {feedback && (
        <p
          className={feedback.ok ? styles.hint : styles.error}
          ref={response}
          tabIndex={-1}
          role={feedback.ok ? "status" : "alert"}
        >
          {feedback.message}
        </p>
      )}
    </div>
  );
}
