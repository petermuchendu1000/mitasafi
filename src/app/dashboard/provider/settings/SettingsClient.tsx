"use client";

import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  Download,
  Eye,
  LifeBuoy,
  LockKeyhole,
  Mail,
  MessageSquare,
} from "lucide-react";
import { AccountClosureControl } from "@/components/dashboard/AccountClosureControl";
import { accountDataHref } from "@/lib/account-data/options";
import type { AccountErasureRequest } from "@/lib/erasure/request-status";
import { SUPPORT_EMAIL } from "@/lib/site/urls";
import {
  deactivateProviderAccount,
  reactivateProviderAccount,
  requestProviderAccountDeletion,
  updateNotificationPreferences,
  type NotificationPreferences,
} from "./actions";
import styles from "./settings.module.css";

const settingsPath = "/dashboard/provider/settings";
const channels = [
  {
    key: "email_notifications",
    label: "Email",
    description: "Job requests and booking updates",
    icon: Mail,
  },
  {
    key: "sms_notifications",
    label: "Text messages",
    description: "Time-sensitive job alerts",
    icon: MessageSquare,
  },
] as const;

const visibilityCopy = {
  visible: [
    "Visible to clients",
    "Clients can find your profile and request your services.",
  ],
  paused: [
    "Profile paused",
    "Your profile and services are hidden from clients.",
  ],
  "in-review": [
    "Verification in review",
    "Your profile can become visible once verification is complete.",
  ],
  resubmit: [
    "Verification needs attention",
    "Review the feedback and send your documents again.",
  ],
  "needs-verification": [
    "Verification incomplete",
    "Finish verification to make your profile eligible to appear.",
  ],
  hidden: [
    "Profile hidden",
    "Contact support if you need help making your profile visible.",
  ],
} as const;

interface SettingsClientProps {
  closureRequest: AccountErasureRequest | null;
  showAccountData?: boolean;
  initialPreferences: NotificationPreferences | null;
  signInPhone: string | null;
  signInEmail: string | null;
  visibility: keyof typeof visibilityCopy;
}

export function SettingsClient({
  closureRequest,
  showAccountData = false,
  initialPreferences,
  signInPhone,
  signInEmail,
  visibility,
}: SettingsClientProps) {
  const [preferences, setPreferences] = useState(initialPreferences);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [privacyNotice, setPrivacyNotice] = useState("");
  const [privacyError, setPrivacyError] = useState("");
  const [savingChannel, startSave] = useTransition();
  const [savingVisibility, startVisibility] = useTransition();
  const [dialogError, setDialogError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const visibilityStatus = useRef<HTMLHeadingElement>(null);
  const [visibilityLabel, visibilityDetail] = visibilityCopy[visibility];

  function toggleChannel(key: (typeof channels)[number]["key"]) {
    if (!preferences || savingChannel) return;
    const initial = preferences;
    const enabled = !preferences[key];

    setNotice("");
    setError("");
    setPreferences({ ...preferences, [key]: enabled });

    startSave(async () => {
      try {
        const result = await updateNotificationPreferences({ [key]: enabled });
        if (result.success) {
          setNotice(
            `${key === "email_notifications" ? "Email alerts" : "Text alerts"} ${enabled ? "turned on" : "turned off"}.`,
          );
          return;
        }
      } catch {
        // Restore the saved value below if the request fails.
      }
      setPreferences(initial);
      setError("We couldn’t save that preference. Try again.");
    });
  }

  function updateVisibility(pause: boolean) {
    if (savingVisibility) return;
    setPrivacyNotice("");
    setPrivacyError("");
    setDialogError("");
    startVisibility(async () => {
      try {
        const result = await (pause
          ? deactivateProviderAccount()
          : reactivateProviderAccount());
        if (!result.success) throw new Error("Could not update visibility");
        dialog.current?.close();
        visibilityStatus.current?.focus();
        setPrivacyNotice(pause ? "Profile paused." : "Profile visible again.");
      } catch {
        const message =
          "We couldn’t update your visibility. Reload and try again.";
        if (pause) setDialogError(message);
        else setPrivacyError(message);
      }
    });
  }

  return (
    <>
      <section className={styles.section} aria-labelledby="alerts-heading">
        <header className={styles.sectionHeading}>
          <h2 id="alerts-heading">Notifications</h2>
          <p>Choose how MitaSafi reaches you about jobs.</p>
        </header>
        <div>
          {preferences ? (
            <ul className={styles.list}>
              {channels.map(({ key, label, description, icon: Icon }) => (
                <li className={styles.row} key={key}>
                  <Icon size={20} strokeWidth={1.65} aria-hidden="true" />
                  <div className={styles.rowText}>
                    <strong id={key}>{label}</strong>
                    <p id={`${key}-detail`}>{description}</p>
                  </div>
                  <button
                    className={styles.switch}
                    type="button"
                    role="switch"
                    aria-checked={preferences[key]}
                    aria-labelledby={key}
                    aria-describedby={`${key}-detail`}
                    aria-disabled={savingChannel}
                    onClick={() => toggleChannel(key)}
                  >
                    <span aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className={styles.loadError}>
              <p>We couldn’t load your notifications.</p>
              <a className={styles.textLink} href={settingsPath}>
                Try again
              </a>
            </div>
          )}
          {notice && (
            <p className={styles.notice} role="status">
              <Check size={16} aria-hidden="true" /> {notice}
            </p>
          )}
          {error && (
            <p className={styles.error} role="alert">
              {error}
            </p>
          )}
        </div>
      </section>

      <section className={styles.section} aria-labelledby="visibility-heading">
        <header className={styles.sectionHeading}>
          <h2 id="visibility-heading">Profile visibility</h2>
        </header>
        <div className={styles.visibility}>
          <div className={styles.row}>
            <Eye size={20} strokeWidth={1.65} aria-hidden="true" />
            <div className={styles.rowText}>
              <h3 ref={visibilityStatus} tabIndex={-1}>
                {visibilityLabel}
              </h3>
              <p>{visibilityDetail}</p>
            </div>
          </div>
          {visibility === "visible" && (
            <button
              className={styles.secondaryButton}
              type="button"
              onClick={() => {
                setDialogError("");
                dialog.current?.showModal();
              }}
            >
              Pause profile
            </button>
          )}
          {visibility === "paused" && (
            <button
              className={styles.primaryButton}
              type="button"
              disabled={savingVisibility}
              onClick={() => updateVisibility(false)}
            >
              {savingVisibility ? "Resuming…" : "Resume profile"}
            </button>
          )}
          {(visibility === "in-review" ||
            visibility === "resubmit" ||
            visibility === "needs-verification") && (
            <Link className={styles.textLink} href="/dashboard/verify-provider">
              {visibility === "needs-verification"
                ? "Finish verification"
                : "Verification details"}{" "}
              <ChevronRight size={16} aria-hidden="true" />
            </Link>
          )}
          {privacyNotice && (
            <p className={styles.notice} role="status">
              <Check size={16} aria-hidden="true" /> {privacyNotice}
            </p>
          )}
          {privacyError && (
            <p className={styles.error} role="alert">
              {privacyError}
            </p>
          )}
        </div>
      </section>

      <section className={styles.section} aria-labelledby="account-heading">
        <header className={styles.sectionHeading}>
          <h2 id="account-heading">Account</h2>
        </header>
        <ul className={styles.list}>
          {(signInPhone || signInEmail) && (
            <li className={styles.row}>
              <LockKeyhole size={20} strokeWidth={1.65} aria-hidden="true" />
              <div className={styles.rowText}>
                <strong>
                  {signInPhone ? "Sign-in phone" : "Sign-in email"}
                </strong>
                <p>
                  <bdi dir="ltr">{signInPhone || signInEmail}</bdi>
                </p>
              </div>
            </li>
          )}
          {showAccountData && (
            <li>
              <Link
                className={styles.row}
                href={accountDataHref("provider")}
                prefetch={false}
              >
                <Download size={20} strokeWidth={1.65} aria-hidden="true" />
                <div className={styles.rowText}>
                  <strong>Download your data</strong>
                  <p>Get a file with your account and business records.</p>
                </div>
                <ChevronRight size={16} aria-hidden="true" />
              </Link>
            </li>
          )}
          <li>
            <a className={styles.row} href={`mailto:${SUPPORT_EMAIL}`}>
              <LifeBuoy size={20} strokeWidth={1.65} aria-hidden="true" />
              <div className={styles.rowText}>
                <strong>Email support</strong>
                <p>Get help with your provider account.</p>
              </div>
              <ArrowUpRight size={16} aria-hidden="true" />
            </a>
          </li>
        </ul>
      </section>

      <section className={styles.section} aria-labelledby="closure-heading">
        <header className={styles.sectionHeading}>
          <h2 id="closure-heading">Closing your account</h2>
        </header>
        <AccountClosureControl
          request={closureRequest}
          requestAction={requestProviderAccountDeletion}
        />
      </section>

      <dialog
        className={styles.dialog}
        ref={dialog}
        aria-labelledby="pause-title"
        aria-describedby="pause-detail"
        onCancel={(event) => {
          if (savingVisibility) event.preventDefault();
        }}
      >
        <h2 id="pause-title">Pause your profile?</h2>
        <p id="pause-detail">
          Clients will stop seeing your profile and services. You can still
          access your messages, earnings and reviews. Resume anytime from
          Settings.
        </p>
        {dialogError && (
          <p className={styles.error} role="alert">
            {dialogError}
          </p>
        )}
        <div className={styles.dialogActions}>
          <button
            type="button"
            className={styles.secondaryButton}
            disabled={savingVisibility}
            onClick={() => dialog.current?.close()}
          >
            Cancel
          </button>
          <button
            type="button"
            className={styles.primaryButton}
            disabled={savingVisibility}
            onClick={() => updateVisibility(true)}
          >
            {savingVisibility ? "Pausing…" : "Pause profile"}
          </button>
        </div>
      </dialog>
    </>
  );
}
