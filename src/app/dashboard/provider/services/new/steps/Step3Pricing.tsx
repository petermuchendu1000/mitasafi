"use client";

import { useState } from "react";
import { useWizard } from "../context";
import { PRICE_TYPES, type PriceType } from "../types";
import styles from "../wizard.module.css";

export function Step3Pricing() {
  const {
    state: { formData },
    updateService,
  } = useWizard();
  const [bulkType, setBulkType] = useState<PriceType>("fixed");
  const [bulkPrice, setBulkPrice] = useState("");
  const services = formData.selectedServices;
  const validBulk =
    bulkType === "quote" ||
    (Number.isFinite(Number(bulkPrice)) && Number(bulkPrice) > 0);

  function applyToAll() {
    if (!validBulk) return;
    for (const service of services) {
      updateService(service.serviceId, {
        priceType: bulkType,
        customPrice: bulkType === "quote" ? null : Number(bulkPrice),
      });
    }
  }

  return (
    <div className={styles.groups}>
      {services.length > 3 && (
        <details className={styles.card}>
          <summary>Set the same price for all services</summary>
          <label className={styles.field}>
            Pricing type
            <select
              value={bulkType}
              onChange={(event) => setBulkType(event.target.value as PriceType)}
            >
              {PRICE_TYPES.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          {bulkType !== "quote" && (
            <label className={styles.field}>
              Price in KES
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={bulkPrice}
                onChange={(event) => setBulkPrice(event.target.value)}
              />
            </label>
          )}
          <button
            className={styles.secondary}
            type="button"
            disabled={!validBulk}
            onClick={applyToAll}
          >
            Apply to all
          </button>
        </details>
      )}
      {services.map((service) => (
        <section className={styles.card} key={service.serviceId}>
          <h3>{service.serviceName}</h3>
          <label className={styles.field}>
            Pricing type
            <select
              value={service.priceType}
              onChange={(event) => {
                const priceType = event.target.value as PriceType;
                updateService(service.serviceId, {
                  priceType,
                  customPrice:
                    priceType === "quote" ? null : service.customPrice,
                });
              }}
            >
              {PRICE_TYPES.map(({ id, label }) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <p className={styles.help}>
            {
              PRICE_TYPES.find(({ id }) => id === service.priceType)
                ?.description
            }
          </p>
          {service.priceType !== "quote" && (
            <label className={styles.field}>
              {service.priceType === "starting_from"
                ? "Starting price in KES"
                : "Price in KES"}
              <input
                type="number"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                value={service.customPrice ?? ""}
                onChange={(event) => {
                  const value = event.target.valueAsNumber;
                  updateService(service.serviceId, {
                    customPrice: Number.isFinite(value) ? value : null,
                  });
                }}
                placeholder="e.g. 2,500"
              />
            </label>
          )}
        </section>
      ))}
    </div>
  );
}
