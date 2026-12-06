"use client";

import { useEffect, useState } from "react";
import { useWizard } from "../context";
import {
  getServicesByCategoryIds,
  type ServiceWithCategory,
} from "@/lib/data/services";
import { CATEGORY_PRICE_DEFAULTS } from "../types";
import styles from "../wizard.module.css";

export function Step2Services() {
  const {
    state: { formData },
    addService,
    removeService,
    isServiceSelected,
  } = useWizard();
  const [services, setServices] = useState<ServiceWithCategory[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const matched = services?.filter((service) =>
    [service.name, service.description, service.category_name, service.subcategory_name, ...(service.keywords ?? [])].some((field) =>
      field?.toLowerCase().includes(search),
    ),
  );

  useEffect(() => {
    let current = true;
    getServicesByCategoryIds(formData.categoryIds)
      .then(({ data, error }) => {
        if (!current) return;
        if (error) setFailed(true);
        else setServices(data);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [formData.categoryIds, attempt]);

  function toggle(service: ServiceWithCategory) {
    if (isServiceSelected(service.id)) {
      removeService(service.id);
      return;
    }
    addService({
      serviceId: service.id,
      serviceName: service.name,
      subcategoryId: service.subcategory_id,
      subcategoryName: service.subcategory_name,
      categoryId: service.category_id,
      categoryName: service.category_name,
      customPrice: null,
      priceType:
        CATEGORY_PRICE_DEFAULTS[service.category_name] || "starting_from",
      description: "",
      experienceYears: null,
    });
  }

  if (failed)
    return (
      <div className={styles.notice}>
        <p>Couldn’t load services.</p>
        <button
          type="button"
          className={styles.secondary}
          onClick={() => {
            setFailed(false);
            setAttempt(attempt + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  if (!matched)
    return (
      <p className={styles.notice} role="status">
        Loading services…
      </p>
    );
  const availableIds = new Set(services?.map(({ id }) => id));
  const unavailableSelections = formData.selectedServices.filter(
    ({ serviceId }) => !availableIds.has(serviceId),
  );

  return (
    <>
      <div className={styles.tools}>
        <label className={styles.field}>
          Search services
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="e.g. Move-out cleaning"
          />
        </label>
        <p className={styles.count} role="status">
          {formData.selectedServices.length} selected
        </p>
      </div>
      {unavailableSelections.length > 0 && (
        <div className={styles.notice}>
          <p>These services are no longer available to add. Remove them from this draft to continue.</p>
          {unavailableSelections.map((service) => (
            <button
              key={service.serviceId}
              type="button"
              className={styles.secondary}
              onClick={() => removeService(service.serviceId)}
            >
              Remove {service.serviceName}
            </button>
          ))}
        </div>
      )}
      <div className={styles.groups}>
        {formData.categoryIds.map((id) => {
          const group = matched.filter((service) => service.category_id === id);
          if (!group.length) return null;
          return (
            <fieldset key={id}>
              <legend>{group[0].category_name || "Services"}</legend>
              <div className={styles.options}>
                {group.map((service) => (
                  <label className={styles.option} key={service.id}>
                    <input
                      type="checkbox"
                      checked={isServiceSelected(service.id)}
                      onChange={() => toggle(service)}
                    />
                    <span>{service.name}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          );
        })}
      </div>
      {!matched.length && <p className={styles.notice}>No services found.</p>}
    </>
  );
}
