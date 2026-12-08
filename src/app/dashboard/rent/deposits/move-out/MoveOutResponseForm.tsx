"use client";

import { useActionState, useState } from "react";
import { moveOutReasonMaxLength } from "@/lib/landlord/lease-move-out";
import { respondToMoveOut } from "./actions";
import controls from "../../utilities/utilities.module.css";
import styles from "./move-out.module.css";

export function MoveOutResponseForm({ id }: { id: string }) {
  const [choice, setChoice] = useState<"accept" | "request_changes" | null>(
    null,
  );
  const [reason, setReason] = useState("");
  const [state, submit, pending] = useActionState(
    respondToMoveOut.bind(null, id),
    {},
  );

  if (state.message) return <p role="status">{state.message}</p>;
  return (
    <div className={styles.controls}>
      {!choice ? (
        <div className={styles.actions}>
          <button
            type="button"
            className={controls.primary}
            onClick={() => setChoice("accept")}
          >
            Accept statement
          </button>
          <button
            type="button"
            className={controls.link}
            onClick={() => setChoice("request_changes")}
          >
            Request changes
          </button>
        </div>
      ) : (
        <form action={submit} className={styles.form}>
          <input type="hidden" name="action" value={choice} />
          {choice === "accept" ? (
            <p>
              Confirm that the deposit and deductions shown above are correct.
            </p>
          ) : (
            <label>
              What needs to change?
              <textarea
                name="reason"
                rows={4}
                required
                maxLength={moveOutReasonMaxLength}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </label>
          )}
          <div className={styles.actions}>
            <button
              type="submit"
              className={controls.primary}
              disabled={pending}
            >
              {pending
                ? "Saving…"
                : choice === "accept"
                  ? "Confirm acceptance"
                  : "Send change request"}
            </button>
            <button
              type="button"
              className={controls.link}
              disabled={pending}
              onClick={() => setChoice(null)}
            >
              Back
            </button>
          </div>
        </form>
      )}
      {state.error && (
        <p role="alert" className={controls.alert}>
          {state.error}
        </p>
      )}
    </div>
  );
}
