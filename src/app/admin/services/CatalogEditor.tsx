"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { saveAdminCatalog } from "@/lib/services/admin-catalog";
import {
  catalogVerificationLevels,
  type CatalogDraft,
  type CatalogEntry,
  type CatalogKind,
  type CatalogOptions,
} from "@/types/admin-catalog";
import { catalogKindsLabels } from "./catalog-view";
import {
  CapabilitiesFields,
  CatalogFieldErrors,
  CatalogPlacement,
  NumberField,
  ParagraphField,
  RequirementsFields,
  SeoFields,
  TextField,
  ToggleField,
  catalogFieldId,
} from "./catalog-fields";
import styles from "./catalog.module.css";

const CatalogFeedback = createContext<(message: string | null) => void>(
  () => {},
);
const saveError = "Couldn’t save this entry. Try again.";
const publicationHints = {
  category:
    "Unpublish this category’s services and subcategories before unpublishing it.",
  subcategory: "Unpublish this subcategory’s services before unpublishing it.",
  service: "Unpublishing stops new bookings. Existing bookings can continue.",
};

export function CatalogSaveFeedback({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<string | null>(null);
  const notice = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (message) notice.current?.focus();
  }, [message]);

  return (
    <CatalogFeedback.Provider value={setMessage}>
      {message && (
        <p className={styles.saved} role="status" ref={notice} tabIndex={-1}>
          {message}
        </p>
      )}
      {children}
    </CatalogFeedback.Provider>
  );
}

function catalogDraft(
  kind: CatalogKind,
  fields: FormData,
  entry: CatalogEntry | null,
): CatalogDraft {
  const text = (name: string) => String(fields.get(name) ?? "").trim();
  const optional = (name: string) => text(name) || null;
  const checked = (name: string) => fields.has(name);
  const numeric = (name: string) =>
    text(name) === "" ? null : Number(text(name));
  const common = {
    name: text("name"),
    slug: text("slug"),
    description: optional("description"),
    is_active: checked("is_active"),
  };
  const seo = {
    meta_title: optional("meta_title"),
    meta_description: optional("meta_description"),
  };

  if (kind === "category") {
    return {
      kind,
      values: {
        ...common,
        ...seo,
        icon: optional("icon"),
        display_order: numeric("display_order") ?? 0,
        is_primary: checked("is_primary"),
      },
    };
  }
  if (kind === "subcategory") {
    return {
      kind,
      values: {
        ...common,
        category_id: text("category_id"),
        display_order: numeric("display_order") ?? 0,
      },
    };
  }

  const previous = entry?.kind === "service" ? entry.values : null;
  const capabilities = entry?.capabilitiesLocked
    ? undefined
    : checked("configure_capabilities")
      ? {
          supports_emergency: checked("capabilities.supports_emergency"),
          emergency_response_sla_minutes: numeric(
            "capabilities.emergency_response_sla_minutes",
          ),
          is_recurring_capable: checked("capabilities.is_recurring_capable"),
          min_booking_notice_hours: numeric(
            "capabilities.min_booking_notice_hours",
          ),
          supports_multi_location: checked(
            "capabilities.supports_multi_location",
          ),
          travel_fee_applies: checked("capabilities.travel_fee_applies"),
          materials_provided_by_provider: checked(
            "capabilities.materials_provided_by_provider",
          ),
          materials_provided_by_customer: checked(
            "capabilities.materials_provided_by_customer",
          ),
          requires_site_visit_default: checked(
            "capabilities.requires_site_visit_default",
          ),
          allows_remote_service: checked("capabilities.allows_remote_service"),
        }
      : previous?.capabilities
        ? null
        : undefined;
  const verificationLevel =
    catalogVerificationLevels.find(
      (level) => level === text("requirements.min_verification_level"),
    ) ?? "basic";
  const requirements = checked("configure_requirements")
    ? {
        min_verification_level: verificationLevel,
        background_check_required: checked(
          "requirements.background_check_required",
        ),
        certification_required: checked("requirements.certification_required"),
        certification_description: optional(
          "requirements.certification_description",
        ),
        min_experience_years: numeric("requirements.min_experience_years"),
        reference_count_required: numeric(
          "requirements.reference_count_required",
        ),
        insurance_required: checked("requirements.insurance_required"),
        review_sla_hours: numeric("requirements.review_sla_hours"),
      }
    : previous?.requirements
      ? null
      : undefined;

  return {
    kind,
    values: {
      ...common,
      ...seo,
      category_id: text("category_id"),
      subcategory_id: optional("subcategory_id"),
      service_type_id: text("service_type_id"),
      short_description: optional("short_description"),
      requires_site_visit: checked("requires_site_visit"),
      keywords: text("keywords")
        .split(/[,\n]/)
        .map((word) => word.trim())
        .filter(Boolean),
      ...(capabilities !== undefined && { capabilities }),
      ...(requirements !== undefined && { requirements }),
    },
  };
}

export function CatalogEditor({
  kind,
  entry,
  options,
  listHref,
  editHref,
}: {
  kind: CatalogKind;
  entry: CatalogEntry | null;
  options: CatalogOptions | null;
  listHref: string;
  editHref: string;
}) {
  const router = useRouter();
  const announce = useContext(CatalogFeedback);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [stale, setStale] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const inFlight = useRef(false);
  const errorNotice = useRef<HTMLDivElement>(null);
  const reload = useRef<HTMLAnchorElement>(null);
  const { label } = catalogKindsLabels[kind];

  useEffect(() => {
    if (stale) {
      reload.current?.focus();
      return;
    }
    for (const field of Object.keys(fieldErrors)) {
      const target = document.getElementById(catalogFieldId(field));
      if (target && !target.matches(":disabled")) {
        const details = target.closest("details");
        if (details) details.open = true;
        target.focus();
        return;
      }
    }
    if (error) errorNotice.current?.focus();
  }, [error, fieldErrors, stale]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (inFlight.current || stale || saved) return;
    const draft = catalogDraft(kind, new FormData(event.currentTarget), entry);
    setError(null);
    setFieldErrors({});

    if (
      draft.kind === "service" &&
      (draft.values.keywords.length > 20 ||
        draft.values.keywords.some((word) => word.length > 50))
    ) {
      setFieldErrors({
        keywords: "Use up to 20 keywords of 50 characters each.",
      });
      return;
    }

    inFlight.current = true;
    setSaving(true);
    announce(null);
    try {
      const result = await saveAdminCatalog(draft, entry?.id, entry?.updatedAt);
      if (result.success) {
        setSaved(true);
        announce(`${label[0].toUpperCase()}${label.slice(1)} saved.`);
        router.replace(listHref);
      } else {
        setError(result.error ?? saveError);
        setFieldErrors(result.fieldErrors ?? {});
        setStale(Boolean(result.stale));
      }
    } catch {
      setError(saveError);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  const values = entry?.values;
  const seo = entry?.kind === "subcategory" ? null : entry?.values;
  const category = entry?.kind === "category" ? entry.values : null;
  const subcategory = entry?.kind === "subcategory" ? entry.values : null;
  const service = entry?.kind === "service" ? entry.values : null;

  return (
    <CatalogFieldErrors.Provider value={fieldErrors}>
      <form
        className={styles.editor}
        aria-labelledby="catalog-title"
        method="post"
        onSubmit={save}
        onInvalid={(event) => {
          if (event.target instanceof HTMLElement) {
            const details = event.target.closest("details");
            if (details) details.open = true;
          }
        }}
      >
        {error && (
          <div
            className={styles.error}
            role="alert"
            ref={errorNotice}
            tabIndex={-1}
          >
            <p>{error}</p>
            {stale && (
              <a href={editHref} ref={reload} className={styles.textLink}>
                Reload editor
              </a>
            )}
          </div>
        )}

        <fieldset
          className={styles.section}
          disabled={saving || saved || stale}
          aria-label="Catalog entry details"
        >
          <div className={styles.formGrid}>
            <TextField
              name="name"
              label="Name"
              value={values?.name}
              maxLength={100}
              required
            />
            <TextField
              name="slug"
              label="Slug"
              value={values?.slug}
              maxLength={100}
              pattern="[a-z0-9]+(?:-[a-z0-9]+)*"
              hint="Lowercase letters, numbers, and dashes."
              required
            />
          </div>
          <ParagraphField
            name="description"
            label="Description"
            value={values?.description}
            maxLength={4000}
          />

          {kind === "category" && (
            <div className={styles.formGrid}>
              <TextField
                name="icon"
                label="Icon name"
                value={category?.icon}
                maxLength={60}
              />
              <NumberField
                name="display_order"
                label="Display order"
                value={category?.display_order ?? 0}
                required
              />
              <ToggleField
                name="is_primary"
                label="Primary category"
                checked={category?.is_primary}
              />
            </div>
          )}
          {kind !== "category" && options && (
            <CatalogPlacement
              options={options}
              categoryId={subcategory?.category_id ?? service?.category_id}
              subcategoryId={service?.subcategory_id}
              typeId={service?.service_type_id}
              isService={kind === "service"}
            />
          )}
          {kind === "subcategory" && (
            <NumberField
              name="display_order"
              label="Display order"
              value={subcategory?.display_order ?? 0}
              required
            />
          )}
          {kind === "service" && (
            <>
              <ParagraphField
                name="short_description"
                label="Short description"
                value={service?.short_description}
                maxLength={240}
              />
              <TextField
                name="keywords"
                label="Keywords"
                value={service?.keywords.join(", ")}
                maxLength={1200}
                hint="Separate keywords with commas. Up to 20, with 50 characters each."
              />
              <ToggleField
                name="requires_site_visit"
                label="Requires a site visit"
                checked={service?.requires_site_visit}
              />
            </>
          )}

          <ToggleField
            name="is_active"
            label="Published"
            checked={values?.is_active}
            hint={entry ? publicationHints[kind] : undefined}
          />
          {kind !== "subcategory" && (
            <SeoFields
              title={seo?.meta_title}
              description={seo?.meta_description}
            />
          )}
          {kind === "service" && (
            <>
              <CapabilitiesFields
                value={service?.capabilities}
                locked={Boolean(entry?.capabilitiesLocked)}
              />
              <RequirementsFields value={service?.requirements} />
            </>
          )}
        </fieldset>

        <div className={styles.actions}>
          <button
            className={`${styles.control} ${styles.primary}`}
            type="submit"
            aria-disabled={saving || saved || stale || undefined}
          >
            {saving || saved ? "Saving…" : `Save ${label}`}
          </button>
          <Link
            className={styles.control}
            href={listHref}
            aria-disabled={saving || undefined}
            onClick={(event) => {
              if (inFlight.current) event.preventDefault();
            }}
          >
            Cancel
          </Link>
        </div>
      </form>
    </CatalogFieldErrors.Provider>
  );
}
