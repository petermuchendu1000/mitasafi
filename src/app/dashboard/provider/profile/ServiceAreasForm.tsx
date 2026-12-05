"use client";

import { useState, useTransition } from "react";
import { Search } from "lucide-react";
import type { NeighborhoodCluster } from "@/types/provider-profile";
import { updateServiceAreas } from "./actions";
import { ProfileSave } from "./ProfileSave";
import styles from "./profile.module.css";

const maxAreas = 10;

export function ServiceAreasForm({
  clusters,
  initialAreas,
  initialRadius,
}: {
  clusters: NeighborhoodCluster[];
  initialAreas: {
    area_name: string;
    area_type: string | null;
    is_primary_area: boolean | null;
  }[];
  initialRadius: number;
}) {
  const neighborhoods = clusters.flatMap((cluster) => cluster.neighborhoods);
  const neighborhoodFor = (name: string) =>
    neighborhoods.find((entry) => entry.name === name);
  const isEditable = (area: (typeof initialAreas)[number]) =>
    (area.area_type === null || area.area_type === "neighborhood") &&
    Boolean(neighborhoodFor(area.area_name));
  const [base, setBase] = useState(() => {
    const primary = initialAreas.find((area) => area.is_primary_area);
    return primary ? (neighborhoodFor(primary.area_name)?.id ?? "") : "";
  });
  const [selected, setSelected] = useState(() => {
    const ids = new Set<string>();
    for (const area of initialAreas.filter(isEditable)) {
      const location = neighborhoodFor(area.area_name);
      if (location) ids.add(location.id);
    }
    if (base) ids.add(base);
    return ids;
  });
  const [radius, setRadius] = useState(
    Math.max(5, Math.min(initialRadius, 50)),
  );
  const [query, setQuery] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const filter = query.trim().toLowerCase();
  const matches = neighborhoods.filter(({ name, city, county }) =>
    `${name} ${city} ${county}`.toLowerCase().includes(filter),
  );
  const legacyAreas = initialAreas.filter((area) => !isEditable(area));

  function selectionFull(id: string) {
    return selected.size >= maxAreas && !selected.has(id);
  }

  function changeBase(id: string) {
    setBase(id);
    if (id) setSelected((previous) => new Set([...previous, id]));
    setNotice("");
    setError("");
  }

  function toggleArea(id: string) {
    setSelected((previous) => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    setNotice("");
    setError("");
  }

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setNotice("");
    startTransition(async () => {
      try {
        const result = await updateServiceAreas({
          base_neighborhood_id: base,
          service_area_ids: [...selected],
          service_radius_km: radius,
        });
        if (result.success) setNotice("Service areas saved.");
        else
          setError(
            result.error || "We couldn’t save your service areas. Try again.",
          );
      } catch {
        setError("We couldn’t save your service areas. Try again.");
      }
    });
  }

  return (
    <form className={styles.form} onSubmit={submit}>
      <fieldset className={styles.fields} disabled={pending}>
        <div className={styles.field}>
          <label htmlFor="profile-base">Base location</label>
          <select
            id="profile-base"
            required
            value={base}
            onChange={(event) => changeBase(event.target.value)}
          >
            <option value="">Choose where you’re based</option>
            {clusters.map(({ cluster, neighborhoods }) => (
              <optgroup key={cluster} label={cluster}>
                {neighborhoods.map(({ id, name }) => (
                  <option key={id} value={id} disabled={selectionFull(id)}>
                    {name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className={styles.field}>
          <label htmlFor="profile-radius">
            Travel radius <span>{radius} km</span>
          </label>
          <input
            id="profile-radius"
            type="range"
            min={5}
            max={50}
            value={radius}
            aria-valuetext={`${radius} kilometres`}
            onChange={(event) => {
              setRadius(Number(event.target.value));
              setNotice("");
            }}
          />
          <p className={styles.hint}>
            5 km <span>50 km</span>
          </p>
        </div>

        <div className={styles.field}>
          <label htmlFor="profile-area-search">
            Find service areas{" "}
            <span>
              {selected.size}/{maxAreas} selected
            </span>
          </label>
          <div className={styles.areaSearch}>
            <Search size={17} aria-hidden="true" />
            <input
              id="profile-area-search"
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search for a town or county"
            />
          </div>
          <div
            className={styles.areaList}
            role="group"
            aria-label="Service areas"
          >
            {matches.length ? (
              matches.map(({ id, name, county }) => (
                <label key={id} className={styles.areaOption}>
                  <input
                    type="checkbox"
                    checked={selected.has(id)}
                    disabled={id === base || selectionFull(id)}
                    onChange={() => toggleArea(id)}
                  />
                  <span>
                    {name} <small>{county}</small>
                  </span>
                  {id === base && <span className={styles.base}>Base</span>}
                </label>
              ))
            ) : (
              <p className={styles.noMatches} role="status">
                No areas found.
              </p>
            )}
          </div>
          {legacyAreas.length > 0 && (
            <p className={styles.hint}>
              Previously added areas kept on your profile:{" "}
              {legacyAreas.map(({ area_name }) => area_name).join(", ")}.
            </p>
          )}
        </div>
      </fieldset>
      <ProfileSave pending={pending} error={error} notice={notice} />
    </form>
  );
}
