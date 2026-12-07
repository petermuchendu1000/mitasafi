"use client";

import { createContext, useContext, useState, type ReactNode } from "react";
import {
  catalogVerificationLevels,
  type CatalogCapabilities,
  type CatalogChoice,
  type CatalogOptions,
  type CatalogRequirements,
} from "@/types/admin-catalog";
import styles from "./catalog.module.css";

export const CatalogFieldErrors = createContext<Record<string, string>>({});

export function catalogFieldId(name: string) {
  return `catalog-field-${name.replace(/^values\./, "")}`;
}

type FieldProps = { name: string; label: string; hint?: string };
type Attributes = {
  id: string;
  name: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
};

function fieldAttributes(
  name: string,
  errors: Record<string, string>,
  hint?: string,
) {
  const id = catalogFieldId(name);
  const error = errors[name] ?? errors[`values.${name}`];
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`]
    .filter(Boolean)
    .join(" ");
  return {
    id,
    error,
    attributes: {
      id,
      name,
      "aria-invalid": error ? true : undefined,
      "aria-describedby": describedBy || undefined,
    } satisfies Attributes,
  };
}

function Field({
  name,
  label,
  hint,
  children,
}: FieldProps & { children: (attributes: Attributes) => ReactNode }) {
  const { id, error, attributes } = fieldAttributes(
    name,
    useContext(CatalogFieldErrors),
    hint,
  );
  return (
    <div className={styles.field}>
      <label htmlFor={id}>{label}</label>
      {children(attributes)}
      {hint && (
        <p className={styles.muted} id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className={styles.fieldError} id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

export function TextField({
  name,
  label,
  hint,
  value,
  maxLength,
  required,
  pattern,
}: FieldProps & {
  value?: string | null;
  maxLength: number;
  required?: boolean;
  pattern?: string;
}) {
  return (
    <Field name={name} label={label} hint={hint}>
      {(attrs) => (
        <input
          {...attrs}
          defaultValue={value ?? ""}
          maxLength={maxLength}
          required={required}
          pattern={pattern}
        />
      )}
    </Field>
  );
}

export function ParagraphField({
  name,
  label,
  hint,
  value,
  maxLength,
  required,
}: FieldProps & {
  value?: string | null;
  maxLength: number;
  required?: boolean;
}) {
  return (
    <Field name={name} label={label} hint={hint}>
      {(attrs) => (
        <textarea
          {...attrs}
          rows={3}
          defaultValue={value ?? ""}
          maxLength={maxLength}
          required={required}
        />
      )}
    </Field>
  );
}

export function NumberField({
  name,
  label,
  value,
  min = 0,
  max = 10000,
  required,
  disabled,
}: FieldProps & {
  value?: number | null;
  min?: number;
  max?: number;
  required?: boolean;
  disabled?: boolean;
}) {
  return (
    <Field name={name} label={label}>
      {(attrs) => (
        <input
          {...attrs}
          type="number"
          inputMode="numeric"
          defaultValue={value ?? ""}
          min={min}
          max={max}
          step={1}
          required={required}
          disabled={disabled}
        />
      )}
    </Field>
  );
}

export function ToggleField({
  name,
  label,
  hint,
  checked,
  onChange,
}: FieldProps & { checked?: boolean; onChange?: (checked: boolean) => void }) {
  const { id, error, attributes } = fieldAttributes(
    name,
    useContext(CatalogFieldErrors),
    hint,
  );
  return (
    <div className={styles.toggle}>
      <label>
        <input
          {...attributes}
          type="checkbox"
          defaultChecked={checked}
          onChange={
            onChange ? (event) => onChange(event.target.checked) : undefined
          }
        />
        {label}
      </label>
      {hint && (
        <p className={styles.muted} id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className={styles.fieldError} id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

type Choice = Pick<CatalogChoice, "id" | "name"> &
  Partial<Pick<CatalogChoice, "isActive">>;

export function ChoiceField({
  name,
  label,
  hint,
  choices,
  value,
  emptyLabel,
  required,
  onChange,
}: FieldProps & {
  choices: Choice[];
  value?: string | null;
  emptyLabel?: string;
  required?: boolean;
  onChange?: (id: string) => void;
}) {
  return (
    <Field name={name} label={label} hint={hint}>
      {(attrs) => (
        <select
          {...attrs}
          defaultValue={value ?? ""}
          required={required}
          onChange={
            onChange ? (event) => onChange(event.target.value) : undefined
          }
        >
          {emptyLabel && <option value="">{emptyLabel}</option>}
          {choices.map((item) => (
            <option key={item.id} value={item.id}>
              {item.name}
              {item.isActive === false ? " (unpublished)" : ""}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function CatalogPlacement({
  options,
  categoryId,
  subcategoryId,
  typeId,
  isService,
}: {
  options: CatalogOptions;
  categoryId?: string | null;
  subcategoryId?: string | null;
  typeId?: string | null;
  isService: boolean;
}) {
  const [category, setCategory] = useState(categoryId ?? "");
  const subcategories = options.subcategories.filter(
    (item) => item.categoryId === category,
  );
  const selectedSubcategory = subcategories.some(
    (item) => item.id === subcategoryId,
  )
    ? subcategoryId
    : null;
  return (
    <div className={styles.formGrid}>
      <ChoiceField
        name="category_id"
        label="Category"
        choices={options.categories}
        value={categoryId}
        emptyLabel="Choose category"
        required
        onChange={setCategory}
      />
      {isService && (
        <>
          <ChoiceField
            name="subcategory_id"
            label="Subcategory"
            key={category}
            choices={subcategories}
            value={selectedSubcategory}
            emptyLabel="No subcategory"
          />
          <ChoiceField
            name="service_type_id"
            label="Service type"
            choices={options.serviceTypes}
            value={typeId}
            emptyLabel="Choose service type"
            hint="Sets the booking flow."
            required
          />
        </>
      )}
    </div>
  );
}

export function SeoFields({
  title,
  description,
}: {
  title?: string | null;
  description?: string | null;
}) {
  return (
    <details className={styles.disclosure}>
      <summary>Search metadata</summary>
      <div className={styles.section}>
        <TextField
          name="meta_title"
          label="Page title"
          value={title}
          maxLength={100}
        />
        <ParagraphField
          name="meta_description"
          label="Meta description"
          value={description}
          maxLength={300}
        />
      </div>
    </details>
  );
}

export function CapabilitiesFields({
  value,
  locked,
}: {
  value?: CatalogCapabilities | null;
  locked: boolean;
}) {
  const [enabled, setEnabled] = useState(Boolean(value));
  const [emergency, setEmergency] = useState(
    Boolean(value?.supports_emergency),
  );
  const lockNote = (
    <p className={styles.muted}>
      Capabilities are locked after the first booking.
    </p>
  );

  if (locked && !value) {
    return (
      <div className={styles.locked}>
        <p>Service capabilities</p>
        {lockNote}
      </div>
    );
  }

  return (
    <div>
      <details className={styles.disclosure}>
        <summary>Service capabilities</summary>
        <div className={styles.section}>
          {!locked && (
            <ToggleField
              name="configure_capabilities"
              label="Configure capabilities"
              checked={enabled}
              onChange={setEnabled}
            />
          )}
          <fieldset
            className={styles.formGrid}
            disabled={locked || !enabled}
            hidden={!enabled}
            aria-label="Capability settings"
          >
            <ToggleField
              name="capabilities.supports_emergency"
              label="Supports emergencies"
              checked={emergency}
              onChange={setEmergency}
            />
            <NumberField
              name="capabilities.emergency_response_sla_minutes"
              label="Emergency response time (minutes)"
              value={value?.emergency_response_sla_minutes}
              min={1}
              max={100000}
              required={emergency && !locked}
              disabled={!emergency && !locked}
            />
            <NumberField
              name="capabilities.min_booking_notice_hours"
              label="Minimum booking notice (hours)"
              value={value?.min_booking_notice_hours}
              max={8760}
            />
            <ToggleField
              name="capabilities.is_recurring_capable"
              label="Supports recurring bookings"
              checked={value?.is_recurring_capable}
            />
            <ToggleField
              name="capabilities.supports_multi_location"
              label="Supports multiple locations"
              checked={value?.supports_multi_location}
            />
            <ToggleField
              name="capabilities.travel_fee_applies"
              label="Travel fee applies"
              checked={value?.travel_fee_applies}
            />
            <ToggleField
              name="capabilities.materials_provided_by_provider"
              label="Provider supplies materials"
              checked={value?.materials_provided_by_provider}
            />
            <ToggleField
              name="capabilities.materials_provided_by_customer"
              label="Customer supplies materials"
              checked={value?.materials_provided_by_customer}
            />
            <ToggleField
              name="capabilities.requires_site_visit_default"
              label="Site visit by default"
              checked={value?.requires_site_visit_default}
            />
            <ToggleField
              name="capabilities.allows_remote_service"
              label="Allows remote service"
              checked={value?.allows_remote_service}
            />
          </fieldset>
        </div>
      </details>
      {locked && lockNote}
    </div>
  );
}

const verificationLabels = {
  basic: "Basic",
  standard: "Standard",
  certified: "Certified",
  background_checked: "Background checked",
} as const;

export function RequirementsFields({
  value,
}: {
  value?: CatalogRequirements | null;
}) {
  const [enabled, setEnabled] = useState(Boolean(value));
  const [certified, setCertified] = useState(
    Boolean(value?.certification_required),
  );
  return (
    <details className={styles.disclosure}>
      <summary>Verification requirements</summary>
      <div className={styles.section}>
        <ToggleField
          name="configure_requirements"
          label="Configure verification requirements"
          checked={enabled}
          onChange={setEnabled}
        />
        <fieldset
          className={styles.formGrid}
          disabled={!enabled}
          hidden={!enabled}
          aria-label="Verification settings"
        >
          <ChoiceField
            name="requirements.min_verification_level"
            label="Minimum verification level"
            value={value?.min_verification_level ?? "basic"}
            choices={catalogVerificationLevels.map((id) => ({
              id,
              name: verificationLabels[id],
            }))}
          />
          <NumberField
            name="requirements.min_experience_years"
            label="Minimum experience (years)"
            value={value?.min_experience_years}
            max={80}
          />
          <NumberField
            name="requirements.reference_count_required"
            label="References required"
            value={value?.reference_count_required}
            max={50}
          />
          <NumberField
            name="requirements.review_sla_hours"
            label="Review target (hours)"
            value={value?.review_sla_hours}
            min={1}
            max={8760}
          />
          <ToggleField
            name="requirements.background_check_required"
            label="Background check required"
            checked={value?.background_check_required}
          />
          <ToggleField
            name="requirements.certification_required"
            label="Certification required"
            checked={certified}
            onChange={setCertified}
          />
          <ToggleField
            name="requirements.insurance_required"
            label="Insurance required"
            checked={value?.insurance_required}
          />
          <ParagraphField
            name="requirements.certification_description"
            label="Certification details"
            value={value?.certification_description}
            maxLength={300}
            required={certified}
          />
        </fieldset>
      </div>
    </details>
  );
}
