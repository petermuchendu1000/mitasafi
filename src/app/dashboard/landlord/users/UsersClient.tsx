"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import { ArrowUpRight, ChevronDown, UserPlus } from "lucide-react";
import { ShareButton } from "@/components/services/ShareButton";
import { propertyTeamPath } from "@/lib/security/route-access";
import { siteUrl } from "@/lib/site/urls";
import {
  CATEGORY_MODES,
  MAINTENANCE_CATEGORIES,
  ROLE_PRESETS,
  STAFF_ACCESS_MODULES,
  accessWarnings,
  choicesFor,
  effectiveStaffLevel,
  staffLevelLabel,
  type AccessLevel,
} from "@/lib/landlord/settings-schema";
import {
  removeStaffMember,
  saveStaffMember,
  setStaffStatus,
  type StaffInput,
} from "../settings/actions";
import { StaffInviteControls } from "./staff-invite-controls";

export interface StaffRow {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  phone: string;
  email: string | null;
  staffRole: string;
  status: string;
  buildingIds: string[];
  allProperties: boolean;
  levels: Record<string, string>;
  categoryMode: "all" | "specific";
  maintenanceCategories: string[];
  linked: boolean;
  inviteExpiresAt: string | null;
}

export interface BuildingRef {
  id: string;
  name: string;
}

const EMPTY: StaffInput = {
  firstName: "",
  lastName: "",
  phone: "",
  email: "",
  staffRole: "",
  allProperties: false,
  buildingIds: [],
  levels: {},
  categoryMode: "all",
  maintenanceCategories: [],
};

const primaryButton =
  "action-primary inline-flex min-h-11 items-center justify-center gap-2 rounded-lg px-4 text-sm font-semibold disabled:opacity-60";
const secondaryButton =
  "inline-flex min-h-11 items-center justify-center rounded-lg border border-gray-200 px-3 text-sm font-medium text-gray-700 hover:border-gray-400 disabled:opacity-60";
const inputClass =
  "mt-1 min-h-11 w-full rounded-lg border border-gray-300 px-3 text-sm text-gray-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand-600";

export function ReloadUsersButton() {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => router.refresh()}
      className="min-h-11 text-sm font-semibold text-brand-700 hover:underline"
    >
      Try again
    </button>
  );
}

function accessMessage(access?: "linked" | "pending" | "paused") {
  switch (access) {
    case "linked":
      return "Account linked.";
    case "paused":
      return "Access paused.";
    case "pending":
      return "Saved. Awaiting account link.";
    default:
      return "Changes saved.";
  }
}

function categoryLabel(category: string) {
  const text = category.replaceAll("_", " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function RoleComparison({ current }: { current: string }) {
  const presets = ROLE_PRESETS.filter((preset) => preset.levels);
  return (
    <details className="group min-w-0 rounded-xl border border-gray-200 bg-white">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm font-semibold text-gray-900 [&::-webkit-details-marker]:hidden">
        Compare role permissions
        <ChevronDown
          aria-hidden="true"
          className="size-4 text-gray-500 group-open:rotate-180"
        />
      </summary>
      <p className="border-t border-gray-200 px-4 py-3 text-xs text-gray-600">
        Other permissions can also allow viewing assigned buildings and units.
      </p>
      <div
        className="overflow-x-auto border-t border-gray-200"
        tabIndex={0}
        role="region"
        aria-label="Role permissions"
      >
        <table className="w-full min-w-[33rem] text-left text-xs">
          <thead>
            <tr className="border-b border-gray-200">
              <th scope="col" className="p-3 font-medium text-gray-700">
                Access
              </th>
              {presets.map((preset) => (
                <th
                  key={preset.value}
                  scope="col"
                  className={`p-3 font-medium ${preset.value === current ? "text-brand-700" : "text-gray-700"}`}
                >
                  {preset.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {STAFF_ACCESS_MODULES.map((module) => (
              <tr key={module.key}>
                <th scope="row" className="p-3 font-medium text-gray-900">
                  {module.label}
                </th>
                {presets.map((preset) => (
                  <td key={preset.value} className="p-3 text-gray-700">
                    {staffLevelLabel(module, preset.levels?.[module.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function UsersClient({
  staff,
  buildings,
  staffEnabled,
  inviteLookupFailed = false,
}: {
  staff: StaffRow[];
  buildings: BuildingRef[];
  staffEnabled: boolean;
  inviteLookupFailed?: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<StaffInput>(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Record<string, string | undefined>
  >({});
  const [removing, setRemoving] = useState<string | null>(null);
  const [busy, start] = useTransition();
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const showEditor = staffEnabled && editing !== null;
  useEffect(() => {
    if (showEditor) editorHeading.current?.focus();
  }, [showEditor]);
  const buildingNames = new Map(
    buildings.map((building) => [building.id, building.name]),
  );

  function openEditor(member?: StaffRow) {
    setNotice(null);
    setError(null);
    setFieldErrors({});
    setRemoving(null);
    setEditing(member?.id ?? "new");
    setDraft(
      member
        ? {
            firstName: member.firstName,
            lastName: member.lastName,
            phone: member.phone,
            email: member.email ?? "",
            staffRole: member.staffRole,
            allProperties: member.allProperties,
          buildingIds: member.buildingIds.filter((id) => buildingNames.has(id)),
            levels: Object.fromEntries(
              STAFF_ACCESS_MODULES.map((module) => [
                module.key,
                effectiveStaffLevel(module, member.levels[module.key]),
              ]),
            ),
            categoryMode: member.categoryMode,
            maintenanceCategories: member.maintenanceCategories,
          }
        : EMPTY,
    );
  }

  function applyPreset(value: string) {
    setFieldErrors((current) => ({ ...current, staffRole: undefined }));
    const preset = ROLE_PRESETS.find((role) => role.value === value);
    setDraft((current) => ({
      ...current,
      staffRole: value,
      levels: preset?.levels ?? current.levels,
      allProperties: preset?.allProperties ?? current.allProperties,
    }));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!staffEnabled || !editing || busy) return;
    setError(null);
    setNotice(null);
    setFieldErrors({});
    if (!draft.staffRole) {
      setFieldErrors({ staffRole: "Choose a role." });
      return;
    }
    start(async () => {
      try {
        const result = await saveStaffMember(
          editing === "new" ? null : editing,
          draft,
        );
        if (!result.success) {
          setFieldErrors(result.fieldErrors ?? {});
          setError(result.error ?? null);
          return;
        }
        setEditing(null);
        setNotice(accessMessage(result.access));
      } catch {
        setError("Couldn’t save this user. Try again.");
      }
    });
  }

  function changeStatus(member: StaffRow) {
    const next = member.status === "suspended" ? "active" : "suspended";
    setNotice(null);
    setError(null);
    setRemoving(null);
    start(async () => {
      try {
        const result = await setStaffStatus(member.id, next);
        if (!result.success) {
          setError(result.error ?? "Couldn’t update access. Try again.");
          return;
        }
        setNotice(accessMessage(result.access));
      } catch {
        setError("Couldn’t update access. Try again.");
      }
    });
  }

  function remove(member: StaffRow) {
    setNotice(null);
    setError(null);
    start(async () => {
      try {
        const result = await removeStaffMember(member.id);
        if (!result.success) {
          setError(result.error ?? "Couldn’t remove this user. Try again.");
          return;
        }
        setRemoving(null);
        setNotice(`${member.fullName} was removed.`);
      } catch {
        setError("Couldn’t remove this user. Try again.");
      }
    });
  }

  const chosenRole = ROLE_PRESETS.find(
    (role) => role.value === draft.staffRole,
  );
  const warnings = draft.staffRole
    ? accessWarnings(draft.levels, draft.allProperties)
    : [];

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="max-w-xl">
          <h1 className="text-2xl font-bold tracking-tight text-gray-900">
            Users
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-gray-600">
            Manage your team’s access to properties and rental records.
          </p>
        </div>
        {staffEnabled && !showEditor && (
          <button
            type="button"
            onClick={() => openEditor()}
            disabled={busy}
            className={primaryButton}
          >
            <UserPlus aria-hidden="true" className="size-4" />
            New user
          </button>
        )}
      </header>

      {!staffEnabled && (
        <div className="rounded-xl border border-gray-200 bg-white px-4 py-3 sm:px-5">
          <p className="text-sm font-semibold text-gray-900">
            Team setup is off.
          </p>
          <p className="mt-1 text-sm text-gray-600">
            Existing permissions still apply. You can pause or remove people here.
            Invite codes can be used once team setup is back on and before they expire.
          </p>
          <Link
            href="/dashboard/landlord/settings"
            className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-brand-700 hover:underline"
          >
            Open Settings <ArrowUpRight aria-hidden="true" className="size-4" />
          </Link>
        </div>
      )}
      {inviteLookupFailed && !showEditor && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 rounded-lg border border-gray-200 px-4 py-2">
          <p role="alert" className="text-sm text-gray-700">
            Invite status is temporarily unavailable.
          </p>
          <ReloadUsersButton />
        </div>
      )}

      {notice && (
        <p
          role="status"
          className="rounded-lg border border-gray-200 px-4 py-3 text-sm text-gray-900"
        >
          {notice}
        </p>
      )}
      {!showEditor && error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 px-4 py-3 text-sm text-red-700"
        >
          {error}
        </p>
      )}

      {!showEditor ? (
        <div className="space-y-4">
          {staff.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4">
              <div className="max-w-xl">
                <h2 className="text-sm font-semibold text-gray-900">Team workspace</h2>
                <p className="mt-1 text-sm leading-relaxed text-gray-600">
                  Share this link with your team. They sign in with the
                  verified MitaSafi phone number you entered for them.
                </p>
              </div>
              <div className="ml-auto">
                <ShareButton
                  title="MitaSafi team workspace"
                  text="Use your verified MitaSafi phone to open the team workspace."
                  url={siteUrl(propertyTeamPath)}
                  itemLabel="team workspace"
                  buttonLabel="Share workspace link"
                  className={secondaryButton}
                />
              </div>
            </div>
          )}
          {staff.length === 0 ? (
            <div className="rounded-xl border border-gray-200 bg-white p-5 sm:p-6">
              <p className="text-sm font-semibold text-gray-900">
                No team members yet
              </p>
              <p className="mt-1 text-sm text-gray-600">
                {staffEnabled
                  ? "Add a team member and choose what they can access."
                  : "Turn on Caretakers and staff in Settings to add someone."}
              </p>
            </div>
          ) : (
            <ul aria-label="Team members" className="space-y-4">
              {staff.map((member) => {
                const paused = member.status === "suspended";
                const linked = member.status === "active" && member.linked;
                const grants = STAFF_ACCESS_MODULES.filter(
                  (module) =>
                    effectiveStaffLevel(module, member.levels[module.key]) !==
                    "none",
                );
                return (
                  <li
                    key={member.id}
                    className="rounded-xl border border-gray-200 bg-white p-4 sm:p-5"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h2 className="break-words text-base font-semibold text-gray-900">
                          {member.fullName}
                        </h2>
                        <p className="mt-1 text-sm text-gray-600">
                          {ROLE_PRESETS.find(
                            (role) => role.value === member.staffRole,
                          )?.label ?? member.staffRole}
                        </p>
                      </div>
                      <p
                        className={`rounded-md border px-2 py-1 text-xs font-medium ${linked ? "border-brand-200 text-brand-700" : "border-gray-200 text-gray-700"}`}
                      >
                        {paused
                          ? "Paused"
                          : linked
                            ? "Linked"
                            : "Awaiting account link"}
                      </p>
                    </div>
                    <div className="mt-4 space-y-2 text-sm text-gray-700">
                      <p className="break-words">
                        {member.phone}
                        {member.email && <> · {member.email}</>}
                      </p>
                      <p className="break-words">
                        {member.allProperties
                          ? "All properties"
                          : member.buildingIds.length
                            ? member.buildingIds
                                .map(
                                  (id) =>
                                    buildingNames.get(id) ??
                                    "Unavailable property",
                                )
                                .join(", ")
                            : "No properties selected"}
                      </p>
                      {grants.length ? (
                        <ul
                          aria-label="Saved permissions"
                          className="flex flex-wrap gap-x-4 gap-y-1"
                        >
                          {grants.map((module) => (
                            <li key={module.key} className="text-xs">
                              <span className="font-semibold">
                                {module.label}
                              </span>
                              {" · "}
                              {staffLevelLabel(
                                module,
                                member.levels[module.key],
                              )}
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p>No permissions selected.</p>
                      )}
                      {grants.some(
                        (module) => module.key === "access_maintenance",
                      ) &&
                        member.categoryMode === "specific" && (
                          <p className="text-xs">
                            Maintenance categories ·{" "}
                            {member.maintenanceCategories
                              .map(categoryLabel)
                              .join(", ") || "None selected"}
                          </p>
                        )}
                    </div>
                    {staffEnabled &&
                      !inviteLookupFailed &&
                      member.status === "invited" &&
                      !member.linked && (
                        <StaffInviteControls
                          id={member.id}
                          name={member.fullName}
                          expiresAt={member.inviteExpiresAt}
                          busy={busy}
                          start={start}
                          buttonClass={secondaryButton}
                        />
                      )}
                    <div className="mt-4 flex flex-wrap gap-2 border-t border-gray-100 pt-3">
                      {removing === member.id ? (
                        <div className="space-y-2">
                          <p className="text-sm text-gray-700">
                            Remove {member.fullName} and revoke their access?
                          </p>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => remove(member)}
                              className={`${secondaryButton} text-red-700`}
                            >
                              Remove user
                            </button>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setRemoving(null)}
                              className={secondaryButton}
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          {staffEnabled && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => openEditor(member)}
                              aria-label={`Edit ${member.fullName}`}
                              className={secondaryButton}
                            >
                              Edit
                            </button>
                          )}
                          {(!paused || staffEnabled) && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => changeStatus(member)}
                              aria-label={`${paused ? "Restore" : "Pause"} ${member.fullName}`}
                              className={secondaryButton}
                            >
                              {paused ? "Restore" : "Pause"}
                            </button>
                          )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => setRemoving(member.id)}
                            aria-label={`Remove ${member.fullName}`}
                            className={secondaryButton}
                          >
                            Remove
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      ) : (
        <form onSubmit={save} noValidate className="space-y-4">
          <div className="rounded-xl border border-gray-200 bg-white p-4 sm:p-6">
            <h2
              ref={editorHeading}
              tabIndex={-1}
              className="text-base font-semibold text-gray-900"
            >
              {editing === "new" ? "New user" : "Edit user"}
            </h2>
            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              {(
                [
                  ["firstName", "First name", "text", "given-name"],
                  ["lastName", "Last name", "text", "family-name"],
                  ["phone", "Sign-in phone number", "tel", "tel"],
                  ["email", "Contact email", "email", "email"],
                ] as const
              ).map(([key, label, type, autoComplete]) => (
                <div key={key} className="min-w-0">
                  <label
                    htmlFor={`user-${key}`}
                    className="block text-sm font-medium text-gray-800"
                  >
                    {label}
                  </label>
                  <input
                    id={`user-${key}`}
                    type={type}
                    autoComplete={autoComplete}
                    value={draft[key] ?? ""}
                    required
                    aria-invalid={Boolean(fieldErrors[key])}
                    aria-describedby={
                      fieldErrors[key]
                        ? `user-${key}-error`
                        : key === "phone"
                          ? "user-phone-hint"
                          : undefined
                    }
                    onChange={(event) =>
                      setDraft({ ...draft, [key]: event.target.value })
                    }
                    className={inputClass}
                  />
                  {key === "phone" && (
                    <p
                      id="user-phone-hint"
                      className="mt-1 text-xs leading-relaxed text-gray-600"
                    >
                      They’ll verify this number to accept an invite.
                    </p>
                  )}
                  {fieldErrors[key] && (
                    <p
                      id={`user-${key}-error`}
                      role="alert"
                      className="mt-1 text-sm text-red-700"
                    >
                      {fieldErrors[key]}
                    </p>
                  )}
                </div>
              ))}
              <div className="sm:col-span-2">
                <label
                  htmlFor="user-role"
                  className="block text-sm font-medium text-gray-800"
                >
                  Role
                </label>
                <select
                  id="user-role"
                  value={draft.staffRole}
                  required
                  aria-invalid={Boolean(fieldErrors.staffRole)}
                  aria-describedby={
                    fieldErrors.staffRole ? "user-role-error" : "user-role-hint"
                  }
                  onChange={(event) => applyPreset(event.target.value)}
                  className={inputClass}
                >
                  <option value="">Select role</option>
                  {ROLE_PRESETS.map((role) => (
                    <option key={role.value} value={role.value}>
                      {role.label}
                    </option>
                  ))}
                </select>
                {fieldErrors.staffRole ? (
                  <p
                    id="user-role-error"
                    role="alert"
                    className="mt-1 text-sm text-red-700"
                  >
                    {fieldErrors.staffRole}
                  </p>
                ) : (
                  <p id="user-role-hint" className="mt-1 text-xs text-gray-600">
                    {chosenRole?.blurb ??
                      "Choose a role or set permissions with Custom."}
                  </p>
                )}
              </div>
            </div>
          </div>

          <fieldset className="min-w-0 rounded-xl border border-gray-200 bg-white px-4 pb-4 sm:px-6 sm:pb-6">
            <legend className="px-1 text-base font-semibold text-gray-900">
              Properties
            </legend>
            <label className="flex min-h-11 items-center gap-2 text-sm text-gray-800">
              <input
                type="checkbox"
                checked={draft.allProperties}
                onChange={(event) =>
                  setDraft({ ...draft, allProperties: event.target.checked })
                }
                className="size-4 shrink-0 accent-brand-600"
              />
              All properties, including future properties
            </label>
            {!draft.allProperties &&
              (buildings.length ? (
                <div className="grid gap-2 sm:grid-cols-2">
                  {buildings.map((building) => {
                    const selected = draft.buildingIds.includes(building.id);
                    return (
                      <label
                        key={building.id}
                        className="flex min-h-11 min-w-0 items-center gap-2 rounded-lg border border-gray-200 px-3 text-sm text-gray-800"
                      >
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() =>
                            setDraft({
                              ...draft,
                              buildingIds: selected
                                ? draft.buildingIds.filter(
                                    (id) => id !== building.id,
                                  )
                                : [...draft.buildingIds, building.id],
                            })
                          }
                          className="size-4 shrink-0 accent-brand-600"
                        />
                        <span className="break-words">{building.name}</span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="text-sm text-gray-600">
                  Add a property to assign it here.
                </p>
              ))}
          </fieldset>

          {draft.staffRole === "custom" ? (
            <fieldset className="min-w-0 rounded-xl border border-gray-200 bg-white px-4 pb-4 sm:px-6 sm:pb-6">
              <legend className="px-1 text-base font-semibold text-gray-900">
                Permissions
              </legend>
              <div className="divide-y divide-gray-100">
                {STAFF_ACCESS_MODULES.map((module) => (
                  <div
                    key={module.key}
                    className="grid items-start gap-2 py-2 sm:grid-cols-[minmax(0,1fr)_minmax(10rem,35%)] sm:items-center sm:gap-4"
                  >
                    <div>
                      <label
                        htmlFor={module.key}
                        className="block text-sm font-semibold text-gray-900"
                      >
                        {module.label} access
                      </label>
                      <p className="mt-1 text-xs text-gray-600">
                        {module.blurb}
                      </p>
                    </div>
                    <select
                      id={module.key}
                      value={effectiveStaffLevel(
                        module,
                        draft.levels[module.key],
                      )}
                      onChange={(event) =>
                        setDraft({
                          ...draft,
                          levels: {
                            ...draft.levels,
                            [module.key]: event.target.value as AccessLevel,
                          },
                        })
                      }
                      className={inputClass}
                    >
                      {choicesFor(module).map((choice) => (
                        <option key={choice.value} value={choice.value}>
                          {choice.label}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </fieldset>
          ) : (
            <RoleComparison current={draft.staffRole} />
          )}

          {draft.levels.access_maintenance &&
            draft.levels.access_maintenance !== "none" && (
              <fieldset className="min-w-0 rounded-xl border border-gray-200 bg-white px-4 pb-4 sm:px-6 sm:pb-6">
                <legend className="px-1 text-base font-semibold text-gray-900">
                  Maintenance categories
                </legend>
                <div className="flex flex-wrap gap-x-5">
                  {CATEGORY_MODES.map((mode) => (
                    <label
                      key={mode.value}
                      className="flex min-h-11 items-center gap-2 text-sm text-gray-800"
                    >
                      <input
                        type="radio"
                        name="maintenance-category-mode"
                        value={mode.value}
                        checked={draft.categoryMode === mode.value}
                        onChange={() =>
                          setDraft({ ...draft, categoryMode: mode.value })
                        }
                        className="size-4 accent-brand-600"
                      />
                      {mode.label}
                    </label>
                  ))}
                </div>
                {draft.categoryMode === "specific" && (
                  <>
                    <div className="flex flex-wrap gap-x-5">
                      {MAINTENANCE_CATEGORIES.map((category) => {
                        const selected =
                          draft.maintenanceCategories.includes(category);
                        return (
                          <label
                            key={category}
                            className="flex min-h-11 items-center gap-2 text-sm text-gray-800"
                          >
                            <input
                              type="checkbox"
                              checked={selected}
                              onChange={() =>
                                setDraft({
                                  ...draft,
                                  maintenanceCategories: selected
                                    ? draft.maintenanceCategories.filter(
                                        (current) => current !== category,
                                      )
                                    : [
                                        ...draft.maintenanceCategories,
                                        category,
                                      ],
                                })
                              }
                              className="size-4 accent-brand-600"
                            />
                            {categoryLabel(category)}
                          </label>
                        );
                      })}
                    </div>
                    {draft.maintenanceCategories.length === 0 && (
                      <p className="text-sm text-gray-600">
                        Select categories to grant access to their maintenance
                        requests.
                      </p>
                    )}
                  </>
                )}
              </fieldset>
            )}

          {warnings.length > 0 && (
            <ul className="space-y-1 rounded-lg border border-amber-200 px-4 py-3 text-sm text-amber-900">
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
          {error && (
            <p role="alert" className="text-sm text-red-700">
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={busy} className={primaryButton}>
              {busy ? "Saving…" : "Save user"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setEditing(null)}
              className={secondaryButton}
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
