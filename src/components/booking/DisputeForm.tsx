"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { ChangeEvent, FormEvent, ReactNode } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, ChevronDown, X } from "lucide-react";
import {
  DISPUTE_REASONS,
  DISPUTE_RESOLUTIONS,
  DISPUTE_DESCRIPTION_MIN,
  DISPUTE_DESCRIPTION_MAX,
  DISPUTE_PHOTO_LIMIT,
  DISPUTE_PHOTO_MAX_BYTES,
  DISPUTE_PHOTO_TYPES,
} from "@/lib/constants/disputes";
import type { DisputeActionResult } from "@/types/bookings";
import styles from "./dispute.module.css";

interface Photo {
  file: File;
  preview: string;
}

export function DisputeForm({
  bookingId,
  statusContent,
}: {
  bookingId: string;
  statusContent: ReactNode;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [photoError, setPhotoError] = useState("");
  const [descriptionError, setDescriptionError] = useState("");
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const busy = useRef(false);
  const previews = useRef(new Set<string>());
  const descriptionInput = useRef<HTMLTextAreaElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const receipt = useRef<HTMLDivElement>(null);
  const showReceipt = submitted || Boolean(statusContent);
  const showedReceipt = useRef(showReceipt);

  useEffect(() => {
    const urls = previews.current;
    return () => urls.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  useEffect(() => {
    if (showReceipt && !showedReceipt.current) receipt.current?.focus();
    showedReceipt.current = showReceipt;
  }, [showReceipt]);

  function addPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length) return;

    const valid = files.filter(
      (file) =>
        DISPUTE_PHOTO_TYPES.includes(file.type) &&
        file.size > 0 &&
        file.size <= DISPUTE_PHOTO_MAX_BYTES,
    );
    const remaining = DISPUTE_PHOTO_LIMIT - photos.length;
    setPhotoError(
      valid.length !== files.length
        ? "Choose JPEG, PNG, or WebP images up to 5 MB each."
        : valid.length > remaining
          ? `You can add up to ${DISPUTE_PHOTO_LIMIT} photos.`
          : "",
    );

    const added = valid.slice(0, remaining).map((file) => {
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      return { file, preview };
    });
    setPhotos((current) => [...current, ...added]);
  }

  function removePhoto(photo: Photo) {
    URL.revokeObjectURL(photo.preview);
    previews.current.delete(photo.preview);
    setPhotos((current) => current.filter((item) => item !== photo));
    setPhotoError("");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    if (description.trim().length < DISPUTE_DESCRIPTION_MIN) {
      setDescriptionError(
        `Add a little more detail (at least ${DISPUTE_DESCRIPTION_MIN} characters).`,
      );
      requestAnimationFrame(() => descriptionInput.current?.focus());
      return;
    }

    const formData = new FormData(event.currentTarget);
    formData.set("description", description.trim());
    photos.forEach(({ file }, index) =>
      formData.set(`evidence_${index}`, file),
    );
    busy.current = true;
    setError("");
    startTransition(async () => {
      try {
        const response = await fetch(
          `/api/services/jobs/${bookingId}/dispute`,
          {
            method: "POST",
            headers: { "X-MitaSafi-Request": "booking-issue" },
            body: formData,
          },
        );
        const result = (await response.json()) as DisputeActionResult;
        if (result.success) {
          previews.current.forEach((url) => URL.revokeObjectURL(url));
          previews.current.clear();
          setSubmitted(true);
          router.refresh();
          return;
        }
        setError(
          result.error || "We couldn’t send your report. Please try again.",
        );
      } catch {
        setError("We couldn’t send your report. Please try again.");
      } finally {
        busy.current = false;
      }
      requestAnimationFrame(() => errorMessage.current?.focus());
    });
  }

  if (showReceipt) {
    return (
      <div ref={receipt} tabIndex={-1} role="region" aria-label="Issue status">
        {statusContent || (
          <section className={styles.result}>
            <h2>
              <Check size={20} aria-hidden="true" /> Issue received
            </h2>
            <p>You can check the status from your booking.</p>
          </section>
        )}
      </div>
    );
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <fieldset disabled={isPending} className={styles.fields}>
        <div className={styles.field}>
          <label htmlFor="issue-reason">What went wrong?</label>
          <select id="issue-reason" name="disputeType" required defaultValue="">
            <option value="" disabled>
              Choose a reason
            </option>
            {Object.entries(DISPUTE_REASONS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className={styles.field}>
          <label htmlFor="issue-description">What happened?</label>
          <textarea
            id="issue-description"
            name="description"
            ref={descriptionInput}
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              setDescriptionError("");
            }}
            rows={3}
            required
            maxLength={DISPUTE_DESCRIPTION_MAX}
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={
              descriptionError ? "issue-description-error" : undefined
            }
            placeholder="Tell us what you expected and what happened."
          />
          {descriptionError && (
            <p
              className={styles.error}
              id="issue-description-error"
              role="alert"
            >
              {descriptionError}
            </p>
          )}
        </div>

        <div className={styles.field}>
          <label htmlFor="issue-outcome">What would help?</label>
          <select
            id="issue-outcome"
            name="desiredResolution"
            required
            defaultValue=""
          >
            <option value="" disabled>
              Choose an outcome
            </option>
            {Object.entries(DISPUTE_RESOLUTIONS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <details className={styles.photos}>
          <summary>
            <Camera size={18} aria-hidden="true" />
            <span>
              Add photos <small>(optional)</small>
            </span>
            {photos.length > 0 && (
              <span className={styles.photoCount}>{photos.length}</span>
            )}
            <ChevronDown
              size={18}
              aria-hidden="true"
              className={styles.chevron}
            />
          </summary>
          <div className={styles.attachments}>
            {photos.length > 0 && (
              <ul className={styles.thumbnails}>
                {photos.map((photo, index) => (
                  <li key={photo.preview}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={photo.preview}
                      alt={`Attached photo ${index + 1}`}
                    />
                    <button
                      type="button"
                      aria-label={`Remove photo ${index + 1}`}
                      onClick={() => removePhoto(photo)}
                    >
                      <X size={17} aria-hidden="true" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {photos.length < DISPUTE_PHOTO_LIMIT && (
              <label className={styles.upload}>
                Choose photos
                <input
                  type="file"
                  accept={DISPUTE_PHOTO_TYPES.join(",")}
                  multiple
                  onChange={addPhotos}
                />
              </label>
            )}
            <p>Up to {DISPUTE_PHOTO_LIMIT} photos, 5 MB each.</p>
            {photoError && (
              <p className={styles.error} role="alert">
                {photoError}
              </p>
            )}
          </div>
        </details>
      </fieldset>

      <p className={styles.next} id="issue-next">
        MitaSafi will review your report and notify the provider. You can follow
        updates here.
      </p>
      {error && (
        <p
          ref={errorMessage}
          className={styles.error}
          tabIndex={-1}
          role="alert"
        >
          {error}
        </p>
      )}
      <button
        className={`action-primary ${styles.submit}`}
        type="submit"
        aria-describedby="issue-next"
        disabled={isPending}
      >
        {isPending ? "Sending report…" : "Send report"}
      </button>
    </form>
  );
}
