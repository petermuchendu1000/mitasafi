"use client";

import Image from "next/image";
import { getServiceListingPrice } from "@/lib/services/listing-price";
import { useWizard } from "../context";
import styles from "../wizard.module.css";

export function Step6Review({
  onEdit,
  disabled,
}: {
  onEdit: (step: number) => void;
  disabled: boolean;
}) {
  const {
    state: { formData },
  } = useWizard();
  const areas = formData.serviceAreas?.names ?? [];

  return (
    <div className={styles.groups}>
      <section className={styles.card} aria-labelledby="review-listings">
        <div className={styles.reviewTitle}>
          <h3 id="review-listings">
            Services ({formData.selectedServices.length})
          </h3>
          <button
            className={styles.secondary}
            type="button"
            disabled={disabled}
            onClick={() => onEdit(2)}
          >
            Edit services
          </button>
        </div>
        <ul className={styles.reviewList}>
          {formData.selectedServices.map((service) => {
            const images =
              formData.serviceImages?.[service.serviceId]?.imageUrls ?? [];
            return (
              <li key={service.serviceId}>
                {images[0] && (
                  <div className={styles.reviewPhoto}>
                    <Image
                      src={images[0]}
                      alt=""
                      fill
                      sizes="64px"
                      unoptimized
                    />
                  </div>
                )}
                <div>
                  <h4>{service.serviceName}</h4>
                  <p>
                    {
                      getServiceListingPrice({
                        type: service.priceType,
                        amount: service.customPrice,
                      }).label
                    }
                  </p>
                  {service.description && <p>{service.description}</p>}
                  <p className={styles.help}>
                    {images.length} {images.length === 1 ? "photo" : "photos"}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
        <div className={styles.editLinks}>
          <button
            className={styles.secondary}
            type="button"
            disabled={disabled}
            onClick={() => onEdit(3)}
          >
            Edit prices
          </button>
          <button
            className={styles.secondary}
            type="button"
            disabled={disabled}
            onClick={() => onEdit(5)}
          >
            Edit photos &amp; descriptions
          </button>
        </div>
      </section>

      <section className={styles.card} aria-labelledby="review-areas">
        <div className={styles.reviewTitle}>
          <h3 id="review-areas">Service areas</h3>
          <button
            className={styles.secondary}
            type="button"
            disabled={disabled}
            onClick={() => onEdit(4)}
          >
            Edit areas
          </button>
        </div>
        <p>{areas.join(", ")}</p>
      </section>

      <p className={styles.help}>
        You can update your services after saving. Customers can see them once
        your provider account is verified.
      </p>
    </div>
  );
}
