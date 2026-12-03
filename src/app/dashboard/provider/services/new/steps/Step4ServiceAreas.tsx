"use client";

import { useEffect, useState } from "react";
import { useWizard } from "../context";
import {
  getNeighborhoodsGrouped,
  type NeighborhoodClusterResult,
} from "../../actions";
import styles from "../wizard.module.css";

export function Step4ServiceAreas() {
  const {
    state: { formData },
    updateFormData,
  } = useWizard();
  const [clusters, setClusters] = useState<NeighborhoodClusterResult[] | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const selected = formData.serviceAreas?.bulk ?? [];
  const search = query.trim().toLowerCase();

  useEffect(() => {
    let current = true;
    getNeighborhoodsGrouped()
      .then(({ clusters, error }) => {
        if (!current) return;
        if (error) setFailed(true);
        else setClusters(clusters);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [attempt]);

  const groups = clusters
    ?.map((group) => ({
      ...group,
      neighborhoods: group.neighborhoods.filter(
        ({ name }) =>
          name.toLowerCase().includes(search) ||
          group.cluster.toLowerCase().includes(search),
      ),
    }))
    .filter((group) => group.neighborhoods.length);

  function toggle(id: string) {
    const next = selected.includes(id)
      ? selected.filter((value) => value !== id)
      : [...selected, id];
    const names = clusters?.flatMap(({ neighborhoods }) =>
      neighborhoods
        .filter((area) => next.includes(area.id))
        .map((area) => area.name),
    );
    updateFormData({ serviceAreas: { bulk: next, names: names ?? [] } });
  }

  if (failed)
    return (
      <div className={styles.notice}>
        <p>Couldn’t load service areas.</p>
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
  if (!groups)
    return (
      <p className={styles.notice} role="status">
        Loading service areas…
      </p>
    );

  return (
    <>
      <div className={styles.tools}>
        <label className={styles.field}>
          Search areas
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="e.g. Juja"
          />
        </label>
        <p className={styles.count} role="status">
          {selected.length} selected
        </p>
      </div>
      <div className={styles.groups}>
        {groups.map(({ cluster, neighborhoods }) => (
          <fieldset key={cluster}>
            <legend>{cluster}</legend>
            <div className={styles.options}>
              {neighborhoods.map(({ id, name }) => (
                <label key={id} className={styles.option}>
                  <input
                    type="checkbox"
                    checked={selected.includes(id)}
                    onChange={() => toggle(id)}
                  />
                  <span>{name}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      {!groups.length && <p className={styles.notice}>No areas found.</p>}
    </>
  );
}
