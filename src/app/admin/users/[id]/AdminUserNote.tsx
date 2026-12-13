"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { addAdminUserNote } from "@/app/admin/users/actions";
import styles from "./user-detail.module.css";

const maxNoteLength = 500;
const saveError = "Couldn’t save the note. Try again.";

export function AdminUserNote({ userId }: { userId: string }) {
  const router = useRouter();
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const feedback = useRef<HTMLParagraphElement>(null);
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ saved: boolean; message: string } | null>(null);

  useEffect(() => {
    if (result?.saved) feedback.current?.focus();
  }, [result]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current) return;

    const note = input.current?.value.trim() ?? "";
    if (!note || note.length > maxNoteLength) {
      setResult({
        saved: false,
        message: !note ? "Enter a note." : "Keep the note to 500 characters or fewer.",
      });
      input.current?.focus();
      return;
    }

    inFlight.current = true;
    setSaving(true);
    setResult(null);
    try {
      const response = await addAdminUserNote(userId, note);
      if (response.ok) {
        if (input.current) input.current.value = "";
        setResult({ saved: true, message: "Note saved." });
        router.refresh();
      } else {
        setResult({ saved: false, message: response.error });
      }
    } catch {
      setResult({ saved: false, message: saveError });
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  return (
    <form className={styles.form} noValidate onSubmit={save} aria-busy={saving}>
      <div className={styles.field}>
        <label htmlFor={`${id}-note`}>Internal note</label>
        <textarea
          id={`${id}-note`}
          ref={input}
          required
          readOnly={saving}
          rows={3}
          maxLength={maxNoteLength}
          aria-describedby={`${id}-hint`}
        />
        <p id={`${id}-hint`}>Visible to admins. Up to 500 characters.</p>
      </div>
      <button className={`${styles.control} ${styles.primary}`} type="submit" aria-disabled={saving || undefined}>
        {saving ? "Saving note…" : "Add note"}
      </button>
      {result && (
        <p
          className={result.saved ? styles.saved : styles.error}
          ref={feedback}
          role={result.saved ? "status" : "alert"}
          tabIndex={result.saved ? -1 : undefined}
        >
          {result.message}
        </p>
      )}
    </form>
  );
}
