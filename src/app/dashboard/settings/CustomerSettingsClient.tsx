/**
 * Customer Settings Client Component
 *
 * Interactive UI for managing customer notification preferences and account actions.
 * Mirrors the provider SettingsClient pattern:
 * - useTransition() for non-blocking server action calls
 * - Optimistic toggle updates with error rollback
 * - useToast() for feedback messages
 * - Confirmation modal for destructive actions
 */

"use client";

import { useState, useTransition, useCallback } from "react";
import Link from "next/link";
import {
  Bell,
  Lock,
  ChevronRight,
  Mail,
  MessageSquare,
  Smartphone,
} from "lucide-react";
import { useToast } from "@/components/ui";
import { AccountClosureControl } from "@/components/dashboard/AccountClosureControl";
import { accountDataHref } from "@/lib/account-data/options";
import type { AccountErasureRequest } from "@/lib/erasure/request-status";
import { SUPPORT_EMAIL } from "@/lib/site/urls";
import {
  updateCustomerNotificationPreferences,
  requestAccountDeletion,
  type NotificationPreferences,
} from "./actions";

// =============================================================================
// TYPES
// =============================================================================

interface CustomerSettingsClientProps {
  initialPreferences: NotificationPreferences;
  closureRequest: AccountErasureRequest | null;
  showAccountData?: boolean;
  signInMethods: { google: boolean; phoneLastFour: string | null };
}

// =============================================================================
// COMPONENT
// =============================================================================

export function CustomerSettingsClient({
  initialPreferences,
  closureRequest,
  showAccountData = false,
  signInMethods,
}: CustomerSettingsClientProps) {
  const { success: showSuccess, error: showError } = useToast();
  const [preferences, setPreferences] = useState(initialPreferences);
  const [isPending, startTransition] = useTransition();
  // ── Toggle a notification preference ──────────────────────────────────────

  const handleToggle = useCallback(
    (key: keyof NotificationPreferences) => {
      const previousValue = preferences[key];
      const newValue = !previousValue;

      // Optimistic update
      setPreferences((prev) => ({ ...prev, [key]: newValue }));

      startTransition(async () => {
        const result = await updateCustomerNotificationPreferences({
          [key]: newValue,
        });

        if (!result.success) {
          // Rollback
          setPreferences((prev) => ({ ...prev, [key]: previousValue }));
          showError("Failed to save", result.error || "Please try again");
        } else {
          showSuccess("Preference saved");
        }
      });
    },
    [preferences, showSuccess, showError],
  );

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="max-w-2xl">
      {/* Header */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Settings</h1>
        <p className="text-sm text-gray-500 mt-1">
          Manage your preferences and account
        </p>
      </div>

      {/* ── Notifications Section ────────────────────────────────────────── */}
      <section className="mb-8">
        <div className="flex items-center gap-2 mb-4">
          <Bell className="w-5 h-5 text-brand-600" />
          <h2 className="text-lg font-semibold text-gray-900">Notifications</h2>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100">
          <NotificationToggle
            icon={Mail}
            label="Email notifications"
            description="Booking updates, confirmations, and provider messages"
            checked={preferences.email_notifications}
            onToggle={() => handleToggle("email_notifications")}
            disabled={isPending}
          />
          <NotificationToggle
            icon={MessageSquare}
            label="SMS notifications"
            description="Urgent booking alerts and reminders via SMS"
            checked={preferences.sms_notifications}
            onToggle={() => handleToggle("sms_notifications")}
            disabled={isPending}
          />
          <NotificationToggle
            icon={Smartphone}
            label="Push notifications"
            description="Real-time browser notifications"
            checked={preferences.push_notifications}
            disabled
            disabledReason="Coming soon"
          />
        </div>
      </section>

      <section className="mb-8" aria-labelledby="sign-in-methods-heading">
        <div className="flex items-center gap-2 mb-4">
          <Lock className="w-5 h-5 text-brand-600" aria-hidden="true" />
          <h2
            id="sign-in-methods-heading"
            className="text-lg font-semibold text-gray-900"
          >
            Sign-in methods
          </h2>
        </div>
        <div className="bg-white rounded-xl border border-gray-200 divide-y divide-gray-100">
          {signInMethods.google || signInMethods.phoneLastFour ? (
            <dl className="divide-y divide-gray-100">
              {signInMethods.google && (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-4">
                  <dt className="text-sm font-medium text-gray-900">Google</dt>
                  <dd className="text-sm text-gray-600">Connected</dd>
                </div>
              )}
              {signInMethods.phoneLastFour && (
                <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 p-4">
                  <dt className="text-sm font-medium text-gray-900">
                    Text message
                  </dt>
                  <dd className="text-sm text-gray-600">
                    Number ending in {signInMethods.phoneLastFour}
                  </dd>
                </div>
              )}
            </dl>
          ) : (
            <p className="p-4 text-sm text-gray-600">
              No Google account or verified mobile number is linked.
            </p>
          )}
          <Link
            href="/contact?topic=support&issue=sign-in-methods"
            prefetch={false}
            className="flex min-h-[44px] items-center justify-between gap-3 p-4 text-sm font-medium text-brand-700 hover:bg-gray-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-700"
          >
            Get help updating a sign-in method
            <ChevronRight size={17} className="shrink-0" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {showAccountData && (
        <section className="mb-8" aria-labelledby="account-data-heading">
          <h2
            id="account-data-heading"
            className="mb-4 text-lg font-semibold text-gray-900"
          >
            Account data
          </h2>
          <Link
            href={accountDataHref("customer")}
            prefetch={false}
            className="flex min-h-[44px] items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4 hover:bg-gray-50"
          >
            <span className="text-sm font-medium text-gray-900">
              Download your data
            </span>
            <ChevronRight
              size={17}
              className="shrink-0 text-gray-500"
              aria-hidden="true"
            />
          </Link>
        </section>
      )}

      <section aria-labelledby="account-closure-heading">
        <h2
          id="account-closure-heading"
          className="mb-4 text-lg font-semibold text-gray-900"
        >
          Closing your account
        </h2>
        <div className="rounded-xl border border-gray-200 bg-white p-4">
          <AccountClosureControl
            request={closureRequest}
            requestAction={requestAccountDeletion}
          />
        </div>
        <p className="mt-3 px-1 text-sm text-gray-600">
          Questions about closure?{" "}
          <a
            href={`mailto:${SUPPORT_EMAIL}`}
            className="text-brand-700 hover:underline"
          >
            Email support
          </a>
        </p>
      </section>
    </div>
  );
}

// =============================================================================
// NOTIFICATION TOGGLE SUBCOMPONENT
// =============================================================================

interface NotificationToggleProps {
  icon: React.ElementType;
  label: string;
  description: string;
  checked: boolean;
  onToggle?: () => void;
  disabled?: boolean;
  disabledReason?: string;
}

function NotificationToggle({
  icon: Icon,
  label,
  description,
  checked,
  onToggle,
  disabled = false,
  disabledReason,
}: NotificationToggleProps) {
  const toggleId = `toggle-${label.toLowerCase().replace(/\s+/g, "-")}`;

  return (
    <div className="flex items-center justify-between p-4">
      <div className="flex items-start gap-3">
        <Icon className="w-5 h-5 text-gray-400 mt-0.5" />
        <div>
          <label
            htmlFor={toggleId}
            className="text-sm font-medium text-gray-900 cursor-pointer"
          >
            {label}
          </label>
          <p className="text-xs text-gray-500 mt-0.5">{description}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {disabledReason && (
          <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 bg-gray-100 px-1.5 py-0.5 rounded">
            {disabledReason}
          </span>
        )}
        {/* The button is a 44px box; the pill inside it stays 24px tall.
            Putting the height on the button itself would have turned the
            switch into a lozenge, and leaving it at 24px left a thumb
            target the size of a shirt button. */}
        <button
          id={toggleId}
          type="button"
          role="switch"
          aria-checked={checked}
          aria-label={label}
          onClick={onToggle}
          disabled={disabled}
          className={`
            grid min-h-[44px] min-w-[44px] place-items-center rounded-lg
            focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-100
            ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}
          `}
        >
          <span
            aria-hidden="true"
            className={`
              relative inline-flex h-6 w-11 items-center rounded-full transition-colors
              ${checked ? "bg-brand-600" : "bg-gray-200"}
            `}
          >
            <span
              className={`
                inline-block h-5 w-5 rounded-full bg-white border border-gray-300
                shadow-sm transition-transform
                ${checked ? "translate-x-5" : "translate-x-0.5"}
              `}
            />
          </span>
        </button>
      </div>
    </div>
  );
}
