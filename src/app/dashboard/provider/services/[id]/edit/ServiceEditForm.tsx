"use client";

import {
  useEffect,
  useRef,
  useState,
  useTransition,
  type FormEvent,
} from "react";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowLeft,
  ArrowUpRight,
  Check,
  ImageIcon,
  Upload,
  X,
} from "lucide-react";
import { updateProviderService, uploadServiceImage } from "../../actions";
import {
  MAX_SERVICE_PRICE,
  servicePriceError,
} from "@/lib/services/service-price";
import {
  editPriceTypes,
  maxPhotoBytes,
  maxServicePhotos,
  readServiceEdit,
  servicePhotoTypes,
  type EditPriceType,
} from "./service-edit-data";
import styles from "./service-edit.module.css";

type DraftPhoto = { src: string; file?: File; uploadedUrl?: string };
type InitialValues = ReturnType<typeof readServiceEdit>;
const maxDescriptionLength = 200;

function Photo({ src, name }: { src: string; name: string }) {
  const [failed, setFailed] = useState(false);
  const safeSource =
    src.startsWith("blob:") ||
    src.startsWith("https://") ||
    src.startsWith("http://") ||
    /^\/(?!\/)/.test(src);
  return (
    <div className={styles.thumbnail}>
      {safeSource && !failed ? (
        <Image
          src={src}
          fill
          sizes="160px"
          unoptimized
          alt={name}
          onError={() => setFailed(true)}
        />
      ) : (
        <span>
          <ImageIcon size={20} aria-hidden="true" /> Photo unavailable
        </span>
      )}
    </div>
  );
}

export function ServiceEditForm({
  serviceId,
  name,
  category,
  initial,
  version,
}: {
  serviceId: string;
  name: string;
  category: string;
  initial: InitialValues;
  version: string | null;
}) {
  const preview = `/dashboard/provider/services/${serviceId}`;
  const [baseline, setBaseline] = useState(initial);
  const [updatedAt, setUpdatedAt] = useState(version);
  const [type, setType] = useState(initial.type);
  const [price, setPrice] = useState(initial.price);
  const [description, setDescription] = useState(initial.description);
  const [photos, setPhotos] = useState<DraftPhoto[]>(
    initial.photos.map((src) => ({ src })),
  );
  const [isPending, startTransition] = useTransition();
  const [status, setStatus] = useState("");
  const [formError, setFormError] = useState("");
  const [photoError, setPhotoError] = useState("");
  const [priceError, setPriceError] = useState("");
  const [leaveTarget, setLeaveTarget] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);
  const objectUrls = useRef(new Set<string>());
  const priceField = useRef<HTMLInputElement>(null);
  const photosField = useRef<HTMLLabelElement>(null);
  const submitting = useRef(false);
  const dirty =
    type !== baseline.type ||
    (type !== "quote" && price !== baseline.price) ||
    description !== baseline.description ||
    photos.length !== baseline.photos.length ||
    photos.some(({ src }, index) => src !== baseline.photos[index]);

  useEffect(() => {
    const urls = objectUrls.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  function addPhotos(files: FileList | null) {
    if (!files?.length) return;
    setStatus("");
    const additions: DraftPhoto[] = [];
    const issues: string[] = [];
    for (const file of Array.from(files)) {
      if (photos.length + additions.length >= maxServicePhotos) {
        issues.push("You can add up to 3 photos.");
        break;
      }
      if (
        !servicePhotoTypes.includes(file.type) ||
        !file.size ||
        file.size > maxPhotoBytes
      ) {
        issues.push(`Choose a JPG, PNG, or WebP up to 5 MB for ${file.name}.`);
        continue;
      }
      const src = URL.createObjectURL(file);
      objectUrls.current.add(src);
      additions.push({ src, file });
    }
    setPhotos([...photos, ...additions]);
    setPhotoError(issues.join(" "));
  }

  function removePhoto(index: number) {
    const src = photos[index].src;
    if (objectUrls.current.delete(src)) URL.revokeObjectURL(src);
    setPhotos(photos.filter((_, position) => position !== index));
    setPhotoError("");
    setStatus("");
    if (photos.length === maxServicePhotos)
      requestAnimationFrame(() =>
        photosField.current?.querySelector("input")?.focus(),
      );
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!dirty || submitting.current) return;
    setFormError("");
    setStatus("");
    const amount = type === "quote" ? null : Number(price);
    // The same rule the column enforces, so a price it cannot hold is named
    // here instead of coming back as a generic save failure.
    const amountError = amount === null ? null : servicePriceError(amount);
    if (amountError) {
      setPriceError(amountError);
      priceField.current?.focus();
      return;
    }
    if (!photos.length) {
      setPhotoError("Add at least one photo before saving.");
      photosField.current?.querySelector("input")?.focus();
      return;
    }

    submitting.current = true;
    startTransition(async () => {
      try {
        const imageUrls: string[] = [];
        for (const photo of photos) {
          if (!photo.file || photo.uploadedUrl) {
            imageUrls.push(photo.uploadedUrl || photo.src);
            continue;
          }
          const payload = new FormData();
          payload.set("file", photo.file);
          payload.set("serviceId", serviceId);
          const result = await uploadServiceImage(payload);
          if (!result.success || !result.data) {
            setFormError(
              `Couldn’t upload ${photo.file.name}. Your changes are still here. Try again.`,
            );
            return;
          }
          const url = result.data.url;
          imageUrls.push(url);
          setPhotos((items) =>
            items.map((item) =>
              item.src === photo.src ? { ...item, uploadedUrl: url } : item,
            ),
          );
        }

        const result = await updateProviderService(serviceId, {
          priceType: type,
          price: amount,
          description,
          imageUrls,
          updatedAt,
        });
        if (!result.success || !result.data) {
          setFormError(
            result.error || "Couldn’t save your changes. Please try again.",
          );
          return;
        }
        const next = {
          type,
          price: amount == null ? "" : String(amount),
          photos: imageUrls,
          description: description.trim(),
        };
        setPhotos(imageUrls.map((src) => ({ src })));
        for (const src of objectUrls.current) URL.revokeObjectURL(src);
        objectUrls.current.clear();
        setUpdatedAt(result.data.updatedAt);
        setPrice(next.price);
        setDescription(next.description);
        setBaseline(next);
        setStatus("Changes saved");
      } catch {
        setFormError(
          "Couldn’t save your changes. Your draft is still here. Try again.",
        );
      } finally {
        submitting.current = false;
      }
    });
  }

  function leave(event: React.MouseEvent<HTMLAnchorElement>, href: string) {
    if (isPending || dirty) event.preventDefault();
    if (!isPending && dirty) {
      setLeaveTarget(href);
      dialog.current?.showModal();
    }
  }

  return (
    <>
      <header className={styles.heading}>
        <Link
          className={styles.link}
          href={preview}
          onClick={(event) => leave(event, preview)}
        >
          <ArrowLeft size={16} aria-hidden="true" /> Service preview
        </Link>
        <h1 id="edit-service">Edit service</h1>
        <p className={styles.service}>
          {name}
          <span>{category}</span>
        </p>
      </header>

      <form className={styles.form} onSubmit={save} noValidate>
        <fieldset disabled={isPending} className={styles.fields}>
          <section className={styles.section} aria-labelledby="pricing-title">
            <h2 id="pricing-title">Pricing</h2>
            <label className={styles.field}>
              Pricing type
              <select
                value={type}
                onChange={(event) => {
                  setType(event.target.value as EditPriceType);
                  setPriceError("");
                  setStatus("");
                }}
                aria-describedby="pricing-help"
              >
                {editPriceTypes.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <p className={styles.hint} id="pricing-help">
              {editPriceTypes.find(({ id }) => id === type)?.description}
            </p>
            {type !== "quote" && (
              <label className={styles.field}>
                {type === "starting_from"
                  ? "Starting price in KES"
                  : "Price in KES"}
                <input
                  ref={priceField}
                  type="number"
                  min="0.01"
                  // Shillings and cents. step="any" invited the three-decimal
                  // prices the column refuses.
                  step="0.01"
                  max={MAX_SERVICE_PRICE}
                  inputMode="decimal"
                  value={price}
                  aria-invalid={!!priceError}
                  aria-describedby={priceError ? "edit-price-error" : undefined}
                  onChange={(event) => {
                    setPrice(event.target.value);
                    setPriceError("");
                    setStatus("");
                  }}
                />
              </label>
            )}
            {priceError && (
              <p className={styles.error} id="edit-price-error" role="alert">
                {priceError}
              </p>
            )}
          </section>

          <section
            className={styles.section}
            aria-labelledby="description-title"
          >
            <h2 id="description-title">
              <label htmlFor="edit-description">Description</label>
            </h2>
            <p className={styles.hint} id="description-help">
              Tell customers what’s included.
            </p>
            <textarea
              id="edit-description"
              rows={4}
              value={description}
              aria-describedby="description-help description-count"
              maxLength={Math.max(
                maxDescriptionLength,
                baseline.description.length,
              )}
              onChange={(event) => {
                setDescription(event.target.value);
                setStatus("");
              }}
            />
            <p id="description-count" className={styles.count}>
              {description.length} /{" "}
              {Math.max(maxDescriptionLength, baseline.description.length)}
            </p>
          </section>

          <section className={styles.section} aria-labelledby="photos-title">
            <div className={styles.sectionTitle}>
              <h2 id="photos-title">Photos</h2>
              <span className={styles.hint}>
                {photos.length} of{" "}
                {Math.max(maxServicePhotos, baseline.photos.length)}
              </span>
            </div>
            <p id="photos-hint" className={styles.hint}>
              Add 1 to 3 photos of your work, up to 5 MB each.
            </p>
            {photos.length > 0 && (
              <ol className={styles.photos}>
                {photos.map(({ src }, index) => (
                  <li key={src}>
                    <Photo src={src} name={`Service photo ${index + 1}`} />
                    <div className={styles.photoTools}>
                      {index === 0 && <span>Cover</span>}
                      <button
                        type="button"
                        className={styles.icon}
                        aria-label={`Remove photo ${index + 1}`}
                        onClick={() => removePhoto(index)}
                      >
                        <X size={17} aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                ))}
              </ol>
            )}
            {photos.length < maxServicePhotos && (
              <label className={styles.upload} ref={photosField}>
                <input
                  type="file"
                  className="sr-only"
                  accept={servicePhotoTypes.join(",")}
                  multiple
                  aria-describedby="photos-hint"
                  onChange={(event) => {
                    addPhotos(event.currentTarget.files);
                    event.currentTarget.value = "";
                  }}
                />
                <Upload size={16} aria-hidden="true" /> Add photos
              </label>
            )}
            {photoError && (
              <p className={styles.error} role="alert">
                {photoError}
              </p>
            )}
          </section>
        </fieldset>

        <footer className={styles.footer}>
          {formError && (
            <p className={styles.error} role="alert">
              {formError}
            </p>
          )}
          <div className={styles.footerRow}>
            {status ? (
              <p className={styles.saved} role="status">
                <Check size={16} aria-hidden="true" /> {status}
              </p>
            ) : (
              <Link
                className={styles.link}
                href={preview}
                onClick={(event) => leave(event, preview)}
              >
                Cancel
              </Link>
            )}
            {status && !dirty ? (
              <Link className={styles.link} href={preview}>
                View preview <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            ) : (
              <button
                className={`${styles.save} action-primary`}
                type="submit"
                disabled={!dirty || isPending}
              >
                {isPending ? "Saving…" : "Save changes"}
              </button>
            )}
          </div>
        </footer>
      </form>

      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby="discard-service-edit"
        aria-describedby="discard-edit-help"
      >
        <h2 id="discard-service-edit">Discard your changes?</h2>
        <p id="discard-edit-help">Your saved listing will stay as it is.</p>
        <div className={styles.footerRow}>
          <button
            type="button"
            className={styles.link}
            onClick={() => dialog.current?.close()}
          >
            Keep editing
          </button>
          <Link className={styles.link} href={leaveTarget || preview}>
            Discard changes
          </Link>
        </div>
      </dialog>
    </>
  );
}
