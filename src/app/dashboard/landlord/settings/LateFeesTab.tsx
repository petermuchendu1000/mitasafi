"use client";

import { useState, useTransition } from "react";
import { Plus, Trash2, Pencil } from "lucide-react";
import {
  LATE_FEE_TYPES,
  LATE_FEE_APPLIES_TO,
  describeLateFeeRule,
} from "@/lib/landlord/settings-schema";
import { Card, Switch, NumberField, Radio } from "./parts";
import { saveLateFeeRule, deleteLateFeeRule } from "./actions";

export interface LateFeeRule {
  id: string;
  enabled: boolean;
  fee_type: string;
  amount: number | null;
  percentage: number | null;
  grace_period_days: number;
  applies_to: string;
  all_properties: boolean;
  building_ids: string[];
}

export interface BuildingRef {
  id: string;
  name: string;
}

const BLANK: LateFeeRule = {
  id: "",
  enabled: true,
  fee_type: "percentage",
  amount: null,
  percentage: 10,
  grace_period_days: 5,
  applies_to: "all_line_items",
  all_properties: true,
  building_ids: [],
};

export function LateFeesTab({
  rules,
  buildings,
}: {
  rules: LateFeeRule[];
  buildings: BuildingRef[];
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [d, setD] = useState<LateFeeRule>(BLANK);
  const [error, setError] = useState<string | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [busy, start] = useTransition();

  const nameOf = (id: string) =>
    buildings.find((b) => b.id === id)?.name ?? "a block you no longer own";

  function save() {
    setError(null);
    setFieldErrors({});
    start(async () => {
      const r = await saveLateFeeRule({
        id: editing === "new" ? null : editing,
        enabled: d.enabled,
        feeType: d.fee_type,
        amount: d.amount,
        percentage: d.percentage,
        gracePeriodDays: d.grace_period_days,
        appliesTo: d.applies_to,
        allProperties: d.all_properties,
        buildingIds: d.building_ids,
      });
      if (r.success) setEditing(null);
      else {
        setFieldErrors((r.fieldErrors ?? {}) as Record<string, string>);
        if (r.error) setError(r.error);
      }
    });
  }

  const input =
    "mt-1 min-h-[44px] w-full rounded-lg border border-gray-300 px-3 py-2 text-base focus:outline-none focus:ring-2 focus:ring-teal-500";

  return (
    <div className="space-y-6">
      <Card
        title="Saved late fee rules"
        description="Keep rules for your records. The lease’s grace period determines when rent shows as late, and rent bills exclude automatic late fees."
      >
        {rules.length === 0 ? (
          <p className="text-sm text-gray-500">No late fee rules saved yet.</p>
        ) : (
          <ul className="divide-y divide-gray-100">
            {rules.map((r) => (
              <li key={r.id} className="py-4 first:pt-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-gray-900">
                      {describeLateFeeRule(r)}
                      {!r.enabled && (
                        <span className="ml-2 px-2 py-0.5 rounded-full text-xs bg-gray-100 text-gray-600">
                          Archived reference
                        </span>
                      )}
                    </p>
                    <p className="mt-1 text-sm text-gray-600">
                      {
                        LATE_FEE_APPLIES_TO.find(
                          (a) => a.value === r.applies_to,
                        )?.label
                      }
                    </p>
                    <p className="mt-1 text-sm text-gray-600">
                      {r.all_properties
                        ? "All properties"
                        : r.building_ids.length === 0
                          ? "No blocks selected"
                          : r.building_ids.map(nameOf).join(", ")}
                    </p>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setEditing(r.id);
                        setD(r);
                        setError(null);
                        setFieldErrors({});
                      }}
                      aria-label={`Edit rule ${describeLateFeeRule(r)}`}
                      className="grid size-11 place-items-center rounded-lg text-gray-600 hover:bg-gray-100"
                    >
                      <Pencil aria-hidden="true" className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setRemoveError(null);
                        start(async () => {
                          const result = await deleteLateFeeRule(r.id);
                          if (!result.success) {
                            setRemoveError(
                              result.error ?? "Couldn't remove the rule.",
                            );
                          } else if (editing === r.id) {
                            setEditing(null);
                          }
                        });
                      }}
                      aria-label={`Remove rule ${describeLateFeeRule(r)}`}
                      className="grid size-11 place-items-center rounded-lg text-red-600 hover:bg-red-50"
                    >
                      <Trash2 aria-hidden="true" className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}

        {removeError && (
          <p role="alert" className="mt-3 text-sm text-red-700">
            {removeError}
          </p>
        )}

        {editing === null && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setEditing("new");
              setD(BLANK);
              setError(null);
              setFieldErrors({});
            }}
            className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg action-primary px-4 text-sm font-medium disabled:opacity-60"
          >
            <Plus aria-hidden="true" className="w-4 h-4" />
            Add a rule
          </button>
        )}
      </Card>

      {editing !== null && (
        <Card
          title={editing === "new" ? "New late fee rule" : "Edit late fee rule"}
        >
          <div className="space-y-4">
            <Switch
              id="lf-enabled"
              checked={d.enabled}
              onChange={(v) => setD({ ...d, enabled: v })}
              label="Mark rule as current"
              description="Saved in your records for reference."
            />

            <div>
              <label
                htmlFor="lf-type"
                className="block text-sm font-medium text-gray-700"
              >
                How it is calculated
              </label>
              <select
                id="lf-type"
                value={d.fee_type}
                onChange={(e) => setD({ ...d, fee_type: e.target.value })}
                className={input}
              >
                {LATE_FEE_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            {d.fee_type === "percentage" ? (
              <div>
                <label
                  htmlFor="lf-pct"
                  className="block text-sm font-medium text-gray-700"
                >
                  Percentage
                </label>
                <input
                  id="lf-pct"
                  type="number"
                  min={0}
                  max={100}
                  value={d.percentage ?? ""}
                  onChange={(e) =>
                    setD({
                      ...d,
                      percentage:
                        e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                  aria-invalid={fieldErrors.percentage ? true : undefined}
                  className={`${input} w-32`}
                />
                {fieldErrors.percentage && (
                  <p role="alert" className="mt-1 text-sm text-red-700">
                    {fieldErrors.percentage}
                  </p>
                )}
              </div>
            ) : (
              <div>
                <label
                  htmlFor="lf-amt"
                  className="block text-sm font-medium text-gray-700"
                >
                  Amount in KES
                </label>
                <input
                  id="lf-amt"
                  type="number"
                  min={0}
                  value={d.amount ?? ""}
                  onChange={(e) =>
                    setD({
                      ...d,
                      amount:
                        e.target.value === "" ? null : Number(e.target.value),
                    })
                  }
                  aria-invalid={fieldErrors.amount ? true : undefined}
                  className={`${input} w-40`}
                />
                {fieldErrors.amount && (
                  <p role="alert" className="mt-1 text-sm text-red-700">
                    {fieldErrors.amount}
                  </p>
                )}
              </div>
            )}

            <div>
              <p className="text-sm font-medium text-gray-700">Grace period</p>
              <p className="text-xs text-gray-500 mb-1">
                Days after the due date listed in this rule.
              </p>
              <NumberField
                id="lf-grace"
                label="Grace period in days"
                value={d.grace_period_days}
                onChange={(n) => setD({ ...d, grace_period_days: n })}
                suffix="days"
                min={0}
                max={60}
              />
            </div>

            <fieldset>
              <legend className="text-sm font-medium text-gray-700">
                Items covered by the rule
              </legend>
              <div className="mt-2 flex flex-col gap-2">
                {LATE_FEE_APPLIES_TO.map((a) => (
                  <Radio
                    key={a.value}
                    name="lf-applies"
                    value={a.value}
                    current={d.applies_to}
                    onChange={(v) => setD({ ...d, applies_to: v })}
                    label={a.label}
                  />
                ))}
              </div>
            </fieldset>

            <fieldset>
              <legend className="text-sm font-medium text-gray-700">
                Blocks covered by the rule
              </legend>
              <label className="mt-2 flex items-center gap-2 text-sm text-gray-800">
                <input
                  type="checkbox"
                  checked={d.all_properties}
                  onChange={() =>
                    setD({ ...d, all_properties: !d.all_properties })
                  }
                  className="w-4 h-4"
                />
                All properties
              </label>
              {!d.all_properties &&
                (buildings.length === 0 ? (
                  <p className="mt-2 text-sm text-gray-500">
                    You have no blocks yet.
                  </p>
                ) : (
                  <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {buildings.map((b) => {
                      const on = d.building_ids.includes(b.id);
                      return (
                        <label
                          key={b.id}
                          className="flex items-center gap-2 text-sm text-gray-800 border border-gray-200 rounded-lg px-3 py-2"
                        >
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={() =>
                              setD({
                                ...d,
                                building_ids: on
                                  ? d.building_ids.filter((x) => x !== b.id)
                                  : [...d.building_ids, b.id],
                              })
                            }
                            className="w-4 h-4"
                          />
                          {b.name}
                        </label>
                      );
                    })}
                  </div>
                ))}
              {!d.all_properties && d.building_ids.length === 0 && (
                <p className="mt-2 text-xs text-gray-600">
                  No blocks selected.
                </p>
              )}
            </fieldset>

            <p className="border-t border-gray-200 pt-3 text-sm text-gray-700">
              {describeLateFeeRule(d)}
            </p>

            {error && (
              <p role="alert" className="text-sm text-red-700">
                {error}
              </p>
            )}

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={save}
                disabled={busy}
                className="min-h-[44px] rounded-lg action-primary px-4 text-sm font-medium disabled:opacity-60"
              >
                {busy ? "Saving…" : "Save rule"}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setEditing(null)}
                className="min-h-[44px] rounded-lg border border-gray-300 px-4 text-sm text-gray-700"
              >
                Cancel
              </button>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
