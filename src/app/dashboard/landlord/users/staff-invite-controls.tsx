import { useEffect, useRef, useState, type TransitionStartFunction } from "react";
import { Copy, KeyRound } from "lucide-react";
import { ShareButton } from "@/components/services/ShareButton";
import { propertyTeamClaimPath } from "@/lib/security/route-access";
import { siteUrl } from "@/lib/site/urls";
import { manageStaffInvite } from "../settings/actions";

const expiryFormat = new Intl.DateTimeFormat("en-KE", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: "Africa/Nairobi",
});

export function StaffInviteControls({
  id,
  name,
  expiresAt,
  busy,
  start,
  buttonClass,
}: {
  id: string;
  name: string;
  expiresAt: string | null;
  busy: boolean;
  start: TransitionStartFunction;
  buttonClass: string;
}) {
  const [issued, setIssued] = useState<{ code: string; expiresAt: string } | null>(null);
  const [expiredAt, setExpiredAt] = useState<string | null>(null);
  const [cancelledAt, setCancelledAt] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    operation: "replace" | "revoke";
    expiresAt: string;
  } | null>(null);
  const [feedback, setFeedback] = useState<{ text: string; error?: boolean } | null>(null);
  const codeHeading = useRef<HTMLParagraphElement>(null);
  const confirmationText = useRef<HTMLParagraphElement>(null);
  const codeField = useRef<HTMLInputElement>(null);
  const activeUntil = expiresAt === expiredAt || expiresAt === cancelledAt ? null : expiresAt;
  const confirm = confirmation?.expiresAt === activeUntil ? confirmation : null;
  // The page payload contains only expiry metadata. The code is available
  // here only after issue, and disappears if the roster or invite changes.
  const code = issued?.expiresAt === activeUntil ? issued.code : null;

  useEffect(() => {
    if (!activeUntil) return;
    const timer = window.setTimeout(() => {
      setExpiredAt(activeUntil);
      setIssued(null);
      setConfirmation(null);
      setFeedback(null);
    }, Math.max(0, Date.parse(activeUntil) - Date.now()));
    return () => window.clearTimeout(timer);
  }, [activeUntil]);

  useEffect(() => {
    if (code) codeHeading.current?.focus();
  }, [code]);
  useEffect(() => {
    if (confirm) confirmationText.current?.focus();
  }, [confirm]);

  function change(operation: "issue" | "revoke", expectedExpiresAt: string | null) {
    if (busy) return;
    setIssued(null);
    setConfirmation(null);
    setFeedback(null);
    start(async () => {
      try {
        const result = await manageStaffInvite(id, operation, expectedExpiresAt);
        if (result.status === "issued") {
          setIssued({ code: result.code, expiresAt: result.expiresAt });
        } else if (result.status === "revoked") {
          setCancelledAt(expectedExpiresAt);
          setFeedback({ text: "Invite cancelled." });
        } else {
          setFeedback({ text: result.error, error: true });
        }
      } catch {
        setFeedback({ text: "Couldn’t confirm the invite change. Refresh Users and check its status.", error: true });
      }
    });
  }

  async function copyCode() {
    if (busy || !code) return;
    try {
      await navigator.clipboard.writeText(code);
      setFeedback({ text: "Invite code copied." });
    } catch {
      codeField.current?.focus();
      codeField.current?.select();
      setFeedback({ text: "Code selected. Copy it to share." });
    }
  }

  return (
    <div className="mt-4 space-y-3 border-t border-gray-100 pt-4">
      {activeUntil && (
        <div>
          <p className="text-sm font-semibold text-gray-900">Invite ready</p>
          <p className="mt-1 text-xs text-gray-600">
            Expires <time dateTime={activeUntil}>{expiryFormat.format(new Date(activeUntil))} EAT</time>
          </p>
        </div>
      )}
      {code && (
        <div className="space-y-3">
          <p ref={codeHeading} tabIndex={-1} className="text-sm font-medium text-gray-900">
            Share the code and invite link with {name}.
          </p>
          <input
            ref={codeField}
            aria-label="Invite code"
            readOnly
            autoComplete="off"
            onFocus={(event) => event.currentTarget.select()}
            value={code.replace(/.{8}(?=.)/g, "$& ")}
            className="min-h-11 w-full max-w-md rounded-lg border border-gray-300 px-2 font-mono text-xs tracking-tight text-gray-900 sm:px-3 sm:text-sm"
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} onClick={copyCode} className={`${buttonClass} gap-1.5`}>
              <Copy aria-hidden="true" className="size-4" />
              Copy code
            </button>
            <ShareButton
              title="MitaSafi team invitation"
              text="Verify the phone number your landlord has for you and enter your invite code."
              url={siteUrl(propertyTeamClaimPath)}
              itemLabel="team invitation"
              buttonLabel="Share invite link"
              className={buttonClass}
            />
            <button type="button" onClick={() => { setIssued(null); setFeedback(null); }} className={buttonClass}>
              Hide code
            </button>
          </div>
        </div>
      )}
      {confirm ? (
        <div className="space-y-2">
          <p ref={confirmationText} tabIndex={-1} className="text-sm text-gray-700">
            {confirm.operation === "replace" ? "Replacing the code cancels the current one." : "Cancel this invite code?"}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => change(confirm.operation === "replace" ? "issue" : "revoke", confirm.expiresAt)}
              className={buttonClass}
            >
              {confirm.operation === "replace" ? "Replace invite code" : "Cancel this invite"}
            </button>
            <button type="button" onClick={() => setConfirmation(null)} className={buttonClass}>
              Go back
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            aria-label={`${activeUntil ? "Replace code for" : "Create invite for"} ${name}`}
            onClick={() => activeUntil
              ? setConfirmation({ operation: "replace", expiresAt: activeUntil })
              : change("issue", null)
            }
            className={`${buttonClass} gap-1.5`}
          >
            <KeyRound aria-hidden="true" className="size-4" />
            {activeUntil ? "Replace code" : "Create invite"}
          </button>
          {activeUntil && (
            <button
              type="button"
              disabled={busy}
              aria-label={`Cancel invite for ${name}`}
              onClick={() => setConfirmation({ operation: "revoke", expiresAt: activeUntil })}
              className={buttonClass}
            >
              Cancel invite
            </button>
          )}
        </div>
      )}
      {feedback && (
        <p role={feedback.error ? "alert" : "status"} className={`text-sm ${feedback.error ? "text-red-700" : "text-gray-700"}`}>
          {feedback.text}
        </p>
      )}
    </div>
  );
}
