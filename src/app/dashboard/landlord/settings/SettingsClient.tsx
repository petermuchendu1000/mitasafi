"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { BadgeCheck, Mail } from "lucide-react";
import { AccountClosureControl } from "@/components/dashboard/AccountClosureControl";
import { accountDataHref } from "@/lib/account-data/options";
import type { AccountErasureRequest } from "@/lib/erasure/request-status";
import type { LegacyOverdueSummaryStatus } from "@/lib/landlord/rent-status";
import {
  GENERAL_TOGGLES,
  LANDLORD_NOTIFICATIONS,
  LEGACY_OVERDUE_SUMMARY_KEYS,
  TENANT_NOTIFICATIONS,
  NOTIFICATION_DELIVERY_NOTE,
  type NotifyGroup,
} from "@/lib/landlord/settings-schema";
import {
  NOTIFICATION_KEYS,
  NOTIFICATION_LABELS,
  sanitiseActiveLandlordSettingsPatch,
  verificationLabel,
  type NotificationPreferences,
  type ProfileFieldErrors,
} from "@/lib/landlord/settings";
import { Card, Switch, NumberField, SaveBar, NotEnabled } from "./parts";
import { LateFeesTab, type LateFeeRule } from "./LateFeesTab";
import { HelpSidebar } from "./HelpSidebar";
import { BankTab } from "./BankTab";
import type { PayoutDestination } from "@/lib/landlord/payment-instructions";
import {
  updateLandlordProfile,
  updateLandlordNotifications,
  requestLandlordAccountDeletion,
  saveLandlordSettings,
} from "./actions";

export interface SettingsProfile {
  fullName: string;
  email: string;
  phone: string;
  role: string;
  isVerified: boolean;
  verificationLevel: string | null;
  memberSince: string | null;
  closureRequest: AccountErasureRequest | null;
}

type Settings = Record<string, unknown>;

const TABS = [
  "General",
  "Users",
  "Late fee",
  "Notifications",
  "Billing",
  "Bank",
  "Integrations",
] as const;
type Tab = (typeof TABS)[number];
type SettingsForm = "General" | "Notifications";
type SettingsMessage = { form: SettingsForm; text: string; error?: true };

const generalToggles = GENERAL_TOGGLES.filter((toggle) => toggle.inForce);
const notificationChannels = NOTIFICATION_KEYS.filter(
  (key) => NOTIFICATION_LABELS[key].inForce,
);
const landlordGroups = activeNotificationGroups(LANDLORD_NOTIFICATIONS);
const landlordGroupsWithoutSummary = activeNotificationGroups(
  LANDLORD_NOTIFICATIONS,
  LEGACY_OVERDUE_SUMMARY_KEYS[0],
);
const tenantGroups = activeNotificationGroups(TENANT_NOTIFICATIONS);

function activeNotificationGroups(groups: NotifyGroup[], excludeKey?: string) {
  return groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => item.inForce && item.key !== excludeKey),
    }))
    .filter((group) => group.items.length > 0);
}

/** Only rendered fields can be submitted, including schedule inputs. */
function visibleKeys(
  form: SettingsForm,
  draft: Settings,
  propertyReminderGroups: NotifyGroup[],
) {
  if (form === "General") return generalToggles.map(({ key }) => key);

  const notificationItems = [...propertyReminderGroups, ...tenantGroups].flatMap(
    ({ items }) => items,
  );

  return notificationItems.flatMap(({ key, numberKey }) => {
    if (!numberKey || !draft[key]) return [key];
    if (numberKey === "overdue_summary_day_1") {
      return [key, numberKey, "overdue_summary_day_2"];
    }
    return [key, numberKey];
  });
}

/** Database defaults for the editable controls before a settings row exists. */
const FALLBACK: Settings = {
  application_screening: true,
  accept_partial_payment: true,
  enable_staff_access: false,
  notify_lease_expiring: true,
  lease_expiry_notice_days: 90,
  notify_overdue_summary: true,
  overdue_summary_day_1: 5,
  overdue_summary_day_2: 10,
  notify_maintenance_submitted: true,
  notify_application_submitted: true,
  tenant_notify_invoice_due_day: true,
  tenant_notify_invoice_late: true,
  tenant_notify_invoice_due_soon: true,
  tenant_invoice_due_notice_days: 5,
  tenant_notify_lease_expiring: true,
  tenant_lease_expiry_notice_days: 90,
};

const rentWorkflows = [
  {
    title: "Rental income worksheet",
    description:
      "Prepare eRITS figures from your rent records. Direct filing requires KRA approval and authorization.",
    href: "/dashboard/landlord/reports/rental-income",
    link: "Open rental income worksheet",
  },
  {
    title: "Settlement matching",
    description:
      "Review matches between rent payments and settlements. Automatic matching uses a verified collection channel and an approved feed.",
    href: "/dashboard/landlord/reconcile/settlements",
    link: "Open settlements",
  },
  {
    title: "Rent updates",
    description:
      "Check rent notices and delivery status. External delivery uses configured channels and each renter’s verified contact and delivery choices.",
    href: "/dashboard/landlord/rent/updates",
    link: "Open rent updates",
  },
];

function NotifyGroupCard({
  group,
  draft,
  onChange,
  showTitle = true,
}: {
  group: NotifyGroup;
  draft: Settings;
  onChange: (key: string, value: boolean | number) => void;
  showTitle?: boolean;
}) {
  return (
    <Card title={showTitle ? group.title : undefined}>
      <ul className="divide-y divide-gray-100">
        {group.items.map((item) => {
          const numberKey = item.numberKey;
          const checked = Boolean(draft[item.key]);
          const summary = numberKey === "overdue_summary_day_1";

          return (
            <li key={item.key} className="py-2 first:pt-0 last:pb-0">
              <Switch
                id={`n-${item.key}`}
                checked={checked}
                onChange={(value) => onChange(item.key, value)}
                label={item.label}
                description={item.description}
              />
              {checked && numberKey && (
                <div className="flex flex-wrap gap-x-5 gap-y-3 pb-2 pl-1">
                  <NumberField
                    id={`n-${numberKey}`}
                    label={summary ? "First summary day" : "Send reminder"}
                    value={Number(draft[numberKey])}
                    onChange={(value) => onChange(numberKey, value)}
                    suffix={summary ? "of the month" : item.numberSuffix}
                    min={item.min}
                    max={item.max}
                    visibleLabel
                  />
                  {summary && (
                    <NumberField
                      id="n-overdue_summary_day_2"
                      label="Second summary day"
                      value={Number(draft.overdue_summary_day_2)}
                      onChange={(value) =>
                        onChange("overdue_summary_day_2", value)
                      }
                      suffix="of the month"
                      min={1}
                      max={28}
                      visibleLabel
                    />
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function ReadOnlyFact({
  label,
  value,
  reason,
  icon: Icon,
}: {
  label: string;
  value: string;
  reason?: string;
  icon?: typeof Mail;
}) {
  return (
    <div className="py-3 border-t border-gray-100 first:border-t-0 first:pt-0">
      <p className="text-sm font-medium text-gray-700">{label}</p>
      <p className="mt-0.5 flex items-center gap-1.5 text-sm text-gray-900">
        {Icon && <Icon aria-hidden="true" className="w-4 h-4 text-gray-400" />}
        {value}
      </p>
      {reason && <p className="mt-0.5 text-xs text-gray-500">{reason}</p>}
    </div>
  );
}

export function SettingsClient({
  profile,
  channels,
  settings: initialSettings,
  lateFeeRules,
  buildings,
  payoutDestinations,
  sampleUnit,
  settingsMissing,
  overdueSummaryStatus,
  showAccountData = false,
}: {
  profile: SettingsProfile;
  channels: NotificationPreferences | null;
  settings: Settings | null;
  lateFeeRules: LateFeeRule[] | null;
  buildings: { id: string; name: string }[];
  payoutDestinations: PayoutDestination[] | null;
  sampleUnit: string | null;
  settingsMissing: boolean;
  overdueSummaryStatus: LegacyOverdueSummaryStatus;
  showAccountData?: boolean;
}) {
  const [tab, setTab] = useState<Tab>("General");

  const initial = useMemo(
    () => ({ ...FALLBACK, ...(initialSettings ?? {}) }),
    [initialSettings],
  );
  const [s, setS] = useState<Settings>(initial);
  const [saved, setSaved] = useState<Settings>(initial);
  const [settingsMsg, setSettingsMsg] = useState<SettingsMessage | null>(null);
  const [savingSettings, startSettings] = useTransition();

  const activeForm = tab === "General" || tab === "Notifications" ? tab : null;
  const propertyReminderGroups =
    overdueSummaryStatus === "available"
      ? landlordGroups
      : landlordGroupsWithoutSummary;
  const dirtyKeys = activeForm
    ? visibleKeys(activeForm, s, propertyReminderGroups).filter(
        (key) => s[key] !== saved[key],
      )
    : [];

  function set(key: string, value: boolean | number) {
    setSettingsMsg((previous) =>
      previous?.form === activeForm ? null : previous,
    );
    setS((prev) => ({ ...prev, [key]: value }));
  }

  function saveSettings() {
    if (!activeForm || dirtyKeys.length === 0 || savingSettings) return;
    setSettingsMsg(null);
    const patch = Object.fromEntries(dirtyKeys.map((key) => [key, s[key]]));
    const validated = sanitiseActiveLandlordSettingsPatch(patch);
    if (!validated || Object.keys(validated).length !== dirtyKeys.length) {
      setSettingsMsg({
        form: activeForm,
        text: "Check the reminder days, then save again.",
        error: true,
      });
      return;
    }
    startSettings(async () => {
      const r = await saveLandlordSettings(validated);
      if (r.success) {
        setSaved((previous) => ({ ...previous, ...validated }));
        setSettingsMsg({ form: activeForm, text: "Saved." });
      } else {
        setSettingsMsg({
          form: activeForm,
          text: r.error ?? "Couldn't save your changes. Try again.",
          error: true,
        });
      }
    });
  }

  const [fullName, setFullName] = useState(profile.fullName);
  const [phone, setPhone] = useState(profile.phone);
  const [fieldErrors, setFieldErrors] = useState<ProfileFieldErrors>({});
  const [profileMsg, setProfileMsg] = useState<string | null>(null);
  const [savingProfile, startProfile] = useTransition();

  const [editedPrefs, setEditedPrefs] =
    useState<NotificationPreferences | null>(null);
  const prefs = channels === null ? null : (editedPrefs ?? channels);
  const [prefError, setPrefError] = useState<string | null>(null);
  const [savingChannel, startPref] = useTransition();

  const input =
    "mt-1 min-h-[44px] w-full rounded-lg border border-gray-300 px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-teal-500";

  function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setFieldErrors({});
    setProfileMsg(null);
    startProfile(async () => {
      const r = await updateLandlordProfile(fullName, phone);
      if (r.success) setProfileMsg("Saved.");
      else {
        setFieldErrors(r.fieldErrors ?? {});
        if (r.error) setProfileMsg(r.error);
      }
    });
  }

  function toggleChannel(key: (typeof NOTIFICATION_KEYS)[number]) {
    if (!prefs || savingChannel) return;
    const next = { ...prefs, [key]: !prefs[key] };
    setEditedPrefs(next);
    setPrefError(null);
    startPref(async () => {
      const r = await updateLandlordNotifications({ [key]: next[key] });
      if (!r.success) {
        setEditedPrefs(prefs);
        setPrefError(r.error ?? "Could not save that.");
      }
    });
  }

  const message =
    settingsMsg?.form === activeForm &&
    (settingsMsg.error || dirtyKeys.length === 0)
      ? settingsMsg
      : null;
  const settingsBar = (
    <SaveBar
      dirty={dirtyKeys.length > 0}
      saving={savingSettings}
      message={message?.text ?? null}
      error={message?.error}
      onSave={saveSettings}
    />
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Settings</h1>
        <p className="mt-1 text-gray-500">
          Manage your profile, rent preferences and reminders.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[9rem_minmax(0,1fr)] xl:grid-cols-[9rem_minmax(0,1fr)_16rem] 2xl:grid-cols-[11rem_minmax(0,1fr)_19rem]">
        <nav aria-label="Settings sections">
          <ul className="flex flex-wrap gap-1 lg:flex-col">
            {TABS.map((t) => (
              <li key={t}>
                <button
                  type="button"
                  onClick={() => setTab(t)}
                  aria-current={tab === t ? "page" : undefined}
                  className={`min-h-[44px] w-full whitespace-nowrap rounded-lg px-3 text-left text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 ${
                    tab === t
                      ? "bg-teal-50 text-teal-800 border border-teal-200"
                      : "text-gray-700 hover:bg-gray-100 border border-transparent"
                  }`}
                >
                  {t}
                </button>
              </li>
            ))}
          </ul>
        </nav>

        <div className="min-w-0 space-y-6">
          {tab === "General" && (
            <>
              <Card
                title="Your details"
                description="What tenants and applicants see when you contact them."
              >
                <form onSubmit={saveProfile} className="space-y-4">
                  <div>
                    <label
                      htmlFor="settings-fullName"
                      className="block text-sm font-medium text-gray-700"
                    >
                      Name
                    </label>
                    <input
                      id="settings-fullName"
                      autoComplete="name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      aria-invalid={fieldErrors.fullName ? true : undefined}
                      className={input}
                    />
                    {fieldErrors.fullName && (
                      <p role="alert" className="mt-1 text-sm text-red-700">
                        {fieldErrors.fullName}
                      </p>
                    )}
                  </div>
                  <div>
                    <label
                      htmlFor="settings-phone"
                      className="block text-sm font-medium text-gray-700"
                    >
                      Contact phone
                    </label>
                    <input
                      id="settings-phone"
                      inputMode="tel"
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      placeholder="0712345678"
                      aria-invalid={fieldErrors.phone ? true : undefined}
                      aria-describedby="settings-phone-hint"
                      className={input}
                    />
                    {fieldErrors.phone ? (
                      <p
                        id="settings-phone-hint"
                        role="alert"
                        className="mt-1 text-sm text-red-700"
                      >
                        {fieldErrors.phone}
                      </p>
                    ) : (
                      <p
                        id="settings-phone-hint"
                        className="mt-1 text-xs text-gray-500"
                      >
                        Tenants can use this number to reach you.
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={savingProfile}
                      className="min-h-[44px] rounded-lg action-primary px-4 text-sm font-medium disabled:opacity-60"
                    >
                      {savingProfile ? "Saving…" : "Save profile"}
                    </button>
                    {profileMsg && (
                      <p role="status" className="text-sm text-gray-600">
                        {profileMsg}
                      </p>
                    )}
                  </div>
                </form>
              </Card>

              <Card title="Account">
                <ReadOnlyFact
                  label="Account email"
                  value={profile.email || "No email on file"}
                  icon={Mail}
                />
                <ReadOnlyFact
                  label="Account type"
                  value={
                    profile.role === "landlord" ? "Landlord" : profile.role
                  }
                  reason="Based on the roles assigned to your account."
                />
                <ReadOnlyFact
                  label="Verification"
                  value={verificationLabel(profile.verificationLevel)}
                  icon={profile.isVerified ? BadgeCheck : undefined}
                />
                {profile.memberSince && (
                  <ReadOnlyFact
                    label="Member since"
                    value={new Date(profile.memberSince).toLocaleDateString(
                      "en-GB",
                      { day: "numeric", month: "long", year: "numeric" },
                    )}
                    reason="The day this account was created."
                  />
                )}
              </Card>

              {settingsMissing ? (
                <NotEnabled what="Feature settings" />
              ) : (
                <Card title="Property preferences">
                  {generalToggles.map((t) => (
                    <Switch
                      key={t.key}
                      id={`toggle-${t.key}`}
                      checked={Boolean(s[t.key])}
                      onChange={(v) => set(t.key, v)}
                      label={t.label}
                      description={t.description}
                    />
                  ))}
                  {settingsBar}
                </Card>
              )}

              {showAccountData && (
                <Card title="Account data">
                  <Link
                    href={accountDataHref("landlord")}
                    prefetch={false}
                    className="inline-flex min-h-[44px] items-center text-sm font-semibold text-brand-700 hover:underline"
                  >
                    Download your data
                  </Link>
                </Card>
              )}

              <Card title="Closing your account">
                <AccountClosureControl
                  request={profile.closureRequest}
                  requestAction={requestLandlordAccountDeletion}
                  buttonLabel="Ask to close my account"
                />
              </Card>
            </>
          )}

          {tab === "Users" && (
            <Card
              title="Caretakers and staff"
              description="Use Users to review your team and manage access to your blocks."
            >
              <Link
                href="/dashboard/landlord/users"
                className="inline-flex min-h-[44px] items-center rounded-lg action-primary px-4 text-sm font-medium"
              >
                Open Users
              </Link>
              {!settingsMissing && !saved.enable_staff_access && (
                <p className="mt-3 max-w-prose text-sm text-gray-600">
                  Turn on Caretakers and staff in General to manage your team in
                  Users. Existing access stays in place.
                </p>
              )}
            </Card>
          )}

          {tab === "Late fee" &&
            (lateFeeRules === null ? (
              <NotEnabled what="Saved late fee rules" />
            ) : (
              <LateFeesTab rules={lateFeeRules} buildings={buildings} />
            ))}
          {tab === "Notifications" && (
            <>
              {prefs === null ? (
                <NotEnabled what="Account alert settings" />
              ) : (
                <Card
                  title="Account alerts"
                  description="Choose how supported account alerts reach you. Changes save automatically."
                >
                  {notificationChannels.map((key) => (
                    <Switch
                      key={key}
                      id={`channel-${key}`}
                      checked={prefs[key]}
                      disabled={savingChannel}
                      onChange={() => toggleChannel(key)}
                      label={NOTIFICATION_LABELS[key].label}
                      description={NOTIFICATION_LABELS[key].description}
                    />
                  ))}
                  {prefError && (
                    <p role="alert" className="mt-3 text-sm text-red-700">
                      {prefError}
                    </p>
                  )}
                </Card>
              )}

              {settingsMissing ? (
                <NotEnabled what="Notification choices" />
              ) : (
                <>
                  <section
                    aria-labelledby="landlord-reminder-heading"
                    className="space-y-3"
                  >
                    <div>
                      <h2
                        id="landlord-reminder-heading"
                        className="text-base font-semibold text-gray-900"
                      >
                        Property emails
                      </h2>
                    </div>
                    {propertyReminderGroups.map((group) => (
                      <NotifyGroupCard
                        key={group.title}
                        group={group}
                        draft={s}
                        onChange={set}
                      />
                    ))}
                    {overdueSummaryStatus !== "available" && (
                      <Card
                        title="Overdue rent summary"
                        description={
                          overdueSummaryStatus === "billing_started"
                            ? "Automatic rent billing has started. Review overdue balances in Rent overview."
                            : "We couldn’t check automatic rent billing. Try again later to change the summary."
                        }
                      >
                        <Link
                          href="/dashboard/landlord/rent"
                          className="inline-flex min-h-[44px] items-center text-sm font-semibold text-brand-700 hover:underline"
                        >
                          Open rent overview
                        </Link>
                      </Card>
                    )}
                  </section>

                  <section
                    aria-labelledby="tenant-reminder-heading"
                    className="space-y-3"
                  >
                    <div>
                      <h2
                        id="tenant-reminder-heading"
                        className="text-base font-semibold text-gray-900"
                      >
                        Renter reminders
                      </h2>
                      <p className="mt-1 text-sm text-gray-600">
                        {NOTIFICATION_DELIVERY_NOTE}
                      </p>
                    </div>
                    {tenantGroups.map((group) => (
                      <NotifyGroupCard
                        key={group.title}
                        group={group}
                        draft={s}
                        onChange={set}
                        showTitle={tenantGroups.length > 1}
                      />
                    ))}
                  </section>

                  <Card>{settingsBar}</Card>
                </>
              )}
            </>
          )}

          {tab === "Billing" && (
            <Card
              title="Rent billing"
              description="Rent checkout uses the amount due on the issued bill. The renter can review their payment before confirming."
            >
              <Link
                href="/dashboard/landlord/rent"
                className="inline-flex min-h-[44px] items-center text-sm font-semibold text-brand-700 hover:underline"
              >
                View rent overview
              </Link>
            </Card>
          )}

          {tab === "Bank" && (
            <BankTab
              destinations={payoutDestinations}
              buildings={buildings}
              sampleUnit={sampleUnit}
            />
          )}

          {tab === "Integrations" && (
            <Card title="Integrations">
              <ul className="divide-y divide-gray-100">
                {rentWorkflows.map(({ title, description, href, link }) => (
                  <li key={href} className="py-3 first:pt-0 last:pb-0">
                    <h3 className="text-sm font-semibold text-gray-900">{title}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-gray-600">
                      {description}
                    </p>
                    <Link
                      href={href}
                      className="inline-flex min-h-[44px] items-center text-sm font-semibold text-brand-700 hover:underline"
                    >
                      {link}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <div className="min-w-0 lg:col-start-2 xl:col-start-auto [&>aside]:w-full">
          <HelpSidebar hideCollectionLink={tab === "Bank"} />
        </div>
      </div>
    </div>
  );
}
