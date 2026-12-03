"use client";

import { useEffect, useState } from "react";
import { getAllCategories, type ServiceCategory } from "@/lib/data/services";
import { useWizard } from "../context";
import styles from "../wizard.module.css";

const maxCategories = 5;

export function Step1Category() {
  const {
    state: { formData },
    updateFormData,
  } = useWizard();
  const [categories, setCategories] = useState<ServiceCategory[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const selected = formData.categoryIds;
  const search = query.trim().toLowerCase();
  const matches = categories?.filter((category) =>
    [category.name, category.description, category.slug].some((field) =>
      field?.toLowerCase().includes(search),
    ),
  );

  useEffect(() => {
    let current = true;
    getAllCategories()
      .then(({ data, error }) => {
        if (!current) return;
        if (error) setFailed(true);
        else setCategories(data.filter((category) => category.is_active));
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  function toggle(id: string) {
    if (selected.includes(id)) {
      updateFormData({
        categoryIds: selected.filter((value) => value !== id),
        selectedServices: formData.selectedServices.filter(
          (service) => service.categoryId !== id,
        ),
      });
    } else if (selected.length < maxCategories) {
      updateFormData({ categoryIds: [...selected, id] });
    }
  }

  if (failed)
    return (
      <div className={styles.notice}>
        <p>Couldn’t load categories.</p>
        <button
          className={styles.secondary}
          type="button"
          onClick={() => {
            setFailed(false);
            setAttempt(attempt + 1);
          }}
        >
          Try again
        </button>
      </div>
    );
  if (!matches)
    return (
      <p className={styles.notice} role="status">
        Loading categories…
      </p>
    );

  return (
    <>
      <div className={styles.tools}>
        <label className={styles.field}>
          Search categories
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="e.g. Cleaning"
          />
        </label>
        <p className={styles.count} role="status">
          {selected.length} of {maxCategories} selected
        </p>
      </div>
      <div className={styles.options}>
        {matches.map((category) => (
          <label className={styles.option} key={category.id}>
            <input
              type="checkbox"
              checked={selected.includes(category.id)}
              disabled={
                selected.length >= maxCategories &&
                !selected.includes(category.id)
              }
              onChange={() => toggle(category.id)}
            />
            <span>{category.name}</span>
          </label>
        ))}
      </div>
      {!matches.length && <p className={styles.notice}>No categories found.</p>}
    </>
  );
}
