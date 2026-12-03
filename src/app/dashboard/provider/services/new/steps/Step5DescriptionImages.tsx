"use client";

import Image from "next/image";
import { useState, type ChangeEvent } from "react";
import { Upload, X } from "lucide-react";
import { useWizard } from "../context";
import { uploadServiceImage } from "../../actions";
import styles from "../wizard.module.css";

const maxPhotos = 3;
const maxFileBytes = 5 * 1024 * 1024;

export function Step5DescriptionImages({
  onBusy,
}: {
  onBusy: (busy: boolean) => void;
}) {
  const {
    state: { formData },
    updateFormData,
    updateService,
  } = useWizard();
  const [uploading, setUploading] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});

  function setPhotos(id: string, imageUrls: string[]) {
    updateFormData({
      serviceImages: { ...formData.serviceImages, [id]: { imageUrls } },
    });
  }

  async function addPhotos(
    event: ChangeEvent<HTMLInputElement>,
    id: string,
    current: string[],
  ) {
    const input = event.currentTarget;
    const files = Array.from(input.files || []).slice(
      0,
      maxPhotos - current.length,
    );
    input.value = "";
    if (uploading || !files.length) return;

    setUploading(id);
    onBusy(true);
    setErrors((previous) => ({ ...previous, [id]: "" }));
    const photos = [...current];
    const failed: string[] = [];

    try {
      for (const file of files) {
        if (!file.type.startsWith("image/") || file.size > maxFileBytes) {
          failed.push(file.name);
          continue;
        }
        const payload = new FormData();
        payload.set("file", file);
        payload.set("serviceId", id);
        try {
          const result = await uploadServiceImage(payload);
          if (result.success && result.data?.url) photos.push(result.data.url);
          else failed.push(file.name);
        } catch {
          failed.push(file.name);
        }
      }
      setPhotos(id, photos);
      if (failed.length) {
        setErrors((previous) => ({
          ...previous,
          [id]: `Couldn’t upload ${failed.join(", ")}. Choose an image under 5 MB and try again.`,
        }));
      }
    } finally {
      setUploading(null);
      onBusy(false);
    }
  }

  return (
    <div className={styles.groups}>
      {formData.selectedServices.map((service) => {
        const id = service.serviceId;
        const photos = formData.serviceImages?.[id]?.imageUrls || [];

        return (
          <section
            key={id}
            className={styles.card}
            aria-labelledby={`details-${id}`}
          >
            <h3 id={`details-${id}`}>{service.serviceName}</h3>
            <label className={styles.field}>
              Description <span className={styles.help}>(optional)</span>
              <textarea
                rows={3}
                value={service.description}
                onChange={(event) =>
                  updateService(id, { description: event.target.value })
                }
                placeholder="Tell customers what’s included."
              />
            </label>
            <div className={styles.photoHeader}>
              <h4>Photos</h4>
              <span className={styles.help}>
                {photos.length} of {maxPhotos} added
              </span>
            </div>
            {photos.length > 0 && (
              <ul className={styles.photos}>
                {photos.map((photo, index) => (
                  <li key={photo}>
                    <div className={styles.thumbnail}>
                      <Image
                        src={photo}
                        alt={`${service.serviceName}, photo ${index + 1}`}
                        fill
                        sizes="96px"
                        unoptimized
                      />
                    </div>
                    <button
                      className={styles.secondary}
                      type="button"
                      aria-label={`Remove photo ${index + 1} for ${service.serviceName}`}
                      disabled={!!uploading}
                      onClick={() =>
                        setPhotos(
                          id,
                          photos.filter((url) => url !== photo),
                        )
                      }
                    >
                      <X size={16} aria-hidden="true" /> Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {photos.length < maxPhotos && (
              <label className={styles.upload}>
                <input
                  type="file"
                  className="sr-only"
                  accept="image/*"
                  multiple
                  disabled={!!uploading}
                  onChange={(event) => void addPhotos(event, id, photos)}
                  aria-label={`Add photos for ${service.serviceName}`}
                />
                <Upload size={17} aria-hidden="true" />
                <span>
                  {uploading === id ? "Uploading photos…" : "Add photos"}
                </span>
              </label>
            )}
            <p className={styles.help}>1 to 3 photos · Up to 5 MB each</p>
            {errors[id] && (
              <p role="alert" className={styles.error}>
                {errors[id]}
              </p>
            )}
          </section>
        );
      })}
    </div>
  );
}
