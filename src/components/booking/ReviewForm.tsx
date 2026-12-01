"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { ChangeEvent, FormEvent } from "react";
import Link from "next/link";
import { Camera, Check, ChevronDown, Star, X } from "lucide-react";
import { submitReview, uploadReviewPhoto } from "@/lib/services/reviews";
import { getRatingLabel, type Review } from "@/types/reviews";
import styles from "./review.module.css";

const ratings = [1, 2, 3, 4, 5] as const;
const dimensions = [
  { key: "qualityRating", label: "Quality of work" },
  { key: "communicationRating", label: "Communication" },
  { key: "timelinessRating", label: "Timeliness" },
  { key: "professionalismRating", label: "Professionalism" },
  { key: "valueRating", label: "Value for money" },
] as const;
const photoTypes = ["image/jpeg", "image/png", "image/webp"];
const photoLimit = 5;
type DimensionKey = (typeof dimensions)[number]["key"];

interface Photo {
  file: File;
  preview: string;
  uploadedUrl?: string;
}

interface ReviewFormProps {
  bookingId: string;
  existingReview: Pick<Review, "rating" | "title" | "review_text"> | null;
}

export function ReviewForm({ bookingId, existingReview }: ReviewFormProps) {
  const [isPending, startTransition] = useTransition();
  const [rating, setRating] = useState(0);
  const [title, setTitle] = useState("");
  const [reviewText, setReviewText] = useState("");
  const [details, setDetails] = useState<Partial<Record<DimensionKey, number>>>(
    {},
  );
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [photoError, setPhotoError] = useState<string>();
  const [error, setError] = useState<string>();
  const [submitted, setSubmitted] = useState(false);
  const submitting = useRef(false);
  const photoUrls = useRef(new Set<string>());
  const resultHeading = useRef<HTMLHeadingElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  const showReceipt = submitted || Boolean(existingReview);
  const wasShowingReceipt = useRef(showReceipt);

  useEffect(() => {
    const previews = photoUrls.current;
    return () => previews.forEach((url) => URL.revokeObjectURL(url));
  }, []);

  useEffect(() => {
    if (showReceipt && !wasShowingReceipt.current)
      resultHeading.current?.focus();
    wasShowingReceipt.current = showReceipt;
  }, [showReceipt]);

  function showError(message: string) {
    setError(message);
    requestAnimationFrame(() => errorMessage.current?.focus());
  }

  function addPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (files.length === 0) return;

    const valid = files.filter(
      (file) => photoTypes.includes(file.type) && file.size <= 5 * 1024 * 1024,
    );
    const remaining = photoLimit - photos.length;
    if (valid.length !== files.length) {
      setPhotoError("Choose JPEG, PNG, or WebP photos up to 5 MB each.");
    } else if (valid.length > remaining) {
      setPhotoError("You can add up to 5 photos.");
    } else {
      setPhotoError(undefined);
    }

    const added = valid.slice(0, remaining).map((file) => {
      const preview = URL.createObjectURL(file);
      photoUrls.current.add(preview);
      return { file, preview };
    });
    setPhotos((current) => [...current, ...added]);
  }

  function removePhoto(photo: Photo) {
    URL.revokeObjectURL(photo.preview);
    photoUrls.current.delete(photo.preview);
    setPhotos((current) => current.filter((item) => item !== photo));
    setPhotoError(undefined);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rating || submitting.current) return;

    submitting.current = true;
    setError(undefined);
    startTransition(async () => {
      try {
        const uploads = await Promise.allSettled(
          photos.map(async (photo) => {
            if (photo.uploadedUrl) return photo;
            const form = new FormData();
            form.append("file", photo.file);
            const result = await uploadReviewPhoto(form);
            if (!result.success || !result.url) return photo;
            return { ...photo, uploadedUrl: result.url };
          }),
        );
        const updatedPhotos = uploads.map((result, index) =>
          result.status === "fulfilled" ? result.value : photos[index],
        );
        setPhotos(updatedPhotos);
        const uploadedUrls = updatedPhotos.flatMap((photo) =>
          photo.uploadedUrl ? [photo.uploadedUrl] : [],
        );
        if (uploadedUrls.length !== photos.length) {
          showError(
            "Some photos couldn’t upload. Try again or remove them to submit your review.",
          );
          return;
        }

        const result = await submitReview(bookingId, {
          rating,
          title: title.trim() || undefined,
          reviewText: reviewText.trim() || undefined,
          ...details,
          photoUrls: uploadedUrls.length ? uploadedUrls : undefined,
        });
        if (!result.success) {
          showError(
            result.error || "We couldn’t submit your review. Please try again.",
          );
          return;
        }

        photoUrls.current.forEach((url) => URL.revokeObjectURL(url));
        photoUrls.current.clear();
        setSubmitted(true);
      } catch {
        showError("We couldn’t submit your review. Please try again.");
      } finally {
        submitting.current = false;
      }
    });
  }

  if (showReceipt) {
    return (
      <section className={styles.result} aria-labelledby="review-saved">
        <h2 id="review-saved" ref={resultHeading} tabIndex={-1}>
          <Check size={20} aria-hidden="true" /> Review submitted
        </h2>
        {existingReview ? (
          <>
            <p>{existingReview.rating} out of 5 stars</p>
            {existingReview.title && (
              <p className={styles.reviewTitle}>{existingReview.title}</p>
            )}
            {existingReview.review_text && (
              <p className={styles.reviewText}>{existingReview.review_text}</p>
            )}
          </>
        ) : (
          <p>Thanks for sharing your experience.</p>
        )}
        <Link
          href={`/dashboard/bookings/${bookingId}`}
          className={styles.outline}
        >
          View booking
        </Link>
      </section>
    );
  }

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      <fieldset className={styles.fields} disabled={isPending}>
        <fieldset
          className={styles.overall}
          aria-describedby="review-rating-help"
        >
          <legend>How was the service?</legend>
          <div className={styles.stars}>
            {ratings.map((value) => (
              <label
                key={value}
                className={value <= rating ? styles.selected : undefined}
              >
                <input
                  type="radio"
                  name="review-rating"
                  value={value}
                  checked={rating === value}
                  onChange={() => {
                    setRating(value);
                    setError(undefined);
                  }}
                  aria-label={`${value} ${value === 1 ? "star" : "stars"} · ${getRatingLabel(value)}`}
                  required
                />
                <Star size={25} aria-hidden="true" />
              </label>
            ))}
          </div>
          <p
            id="review-rating-help"
            className={styles.score}
            aria-live="polite"
          >
            {rating
              ? `${rating} out of 5 · ${getRatingLabel(rating)}`
              : "Choose a rating from 1 to 5."}
          </p>
        </fieldset>

        <label className={styles.field}>
          <span>
            Your review <span className={styles.optional}>(optional)</span>
          </span>
          <textarea
            value={reviewText}
            onChange={(event) => setReviewText(event.target.value)}
            placeholder="What went well? What could be better?"
            rows={3}
            maxLength={2000}
          />
        </label>

        <details className={styles.more}>
          <summary>
            <span>
              Add more detail{" "}
              <span className={styles.optional}>(optional)</span>
            </span>
            <ChevronDown size={18} aria-hidden="true" />
          </summary>
          <div className={styles.extra}>
            <label className={styles.field}>
              Review title
              <input
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                maxLength={100}
              />
            </label>
            <fieldset className={styles.dimensions}>
              <legend>Rate specific areas</legend>
              {dimensions.map(({ key, label }) => (
                <div className={styles.dimension} key={key}>
                  <label htmlFor={key}>{label}</label>
                  <select
                    id={key}
                    value={details[key] ?? ""}
                    onChange={(event) =>
                      setDetails((current) => ({
                        ...current,
                        [key]: event.target.value
                          ? Number(event.target.value)
                          : undefined,
                      }))
                    }
                  >
                    <option value="">Skip</option>
                    {ratings.map((value) => (
                      <option key={value} value={value}>
                        {value} out of 5 · {getRatingLabel(value)}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </fieldset>
            <div>
              <p className={styles.photoLabel}>Photos of the work</p>
              {photos.length > 0 && (
                <ul className={styles.photos}>
                  {photos.map((photo, index) => (
                    <li key={photo.preview}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={photo.preview}
                        alt={`Selected photo ${index + 1}`}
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
              {photos.length < photoLimit && (
                <label className={styles.upload}>
                  <Camera size={17} aria-hidden="true" /> Add photos
                  <input
                    type="file"
                    className={styles.srOnly}
                    accept={photoTypes.join(",")}
                    multiple
                    onChange={addPhotos}
                  />
                </label>
              )}
              <p className={styles.optional}>
                {photos.length} of 5 photos · Up to 5 MB each
              </p>
              {photoError && (
                <p className={styles.error} role="alert">
                  {photoError}
                </p>
              )}
            </div>
          </div>
        </details>
      </fieldset>
      <p className={styles.visibility} id="review-visibility">
        Your review and photos may appear on the provider’s public profile. Keep
        addresses and phone numbers out.
      </p>
      {error && (
        <p
          className={styles.error}
          role="alert"
          ref={errorMessage}
          tabIndex={-1}
        >
          {error}
        </p>
      )}
      <button
        type="submit"
        className={`action-primary ${styles.submit}`}
        disabled={!rating || isPending}
        aria-describedby="review-visibility"
      >
        {isPending ? "Submitting review…" : "Submit review"}
      </button>
    </form>
  );
}
