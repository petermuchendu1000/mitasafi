"use client";

import { useRef, useState } from "react";
import { marketplaceAreaNames } from "@/lib/site/marketplace";
import { townNames } from "@/lib/site/places";
import type { LocationType } from "@/types/bookings";
import styles from "./BookingRequestForm.module.css";

export interface SavedLocation {
  id: string;
  label: string | null;
  address_line1: string;
  area: string | null;
  city: string | null;
}

export interface LocationData {
  locationId?: string;
  addressLine1: string;
  addressLine2: string;
  area: string;
  city: string;
  accessNotes: string;
  locationType: LocationType | "";
  saveLocation: boolean;
  locationLabel: string;
}

interface LocationPickerProps {
  savedLocations: SavedLocation[];
  value: LocationData;
  onChange: (data: LocationData) => void;
}

const emptyAddress: LocationData = {
  addressLine1: "", addressLine2: "", area: "", city: "",
  accessNotes: "", locationType: "", saveLocation: false, locationLabel: "",
};

export function LocationPicker({ savedLocations, value, onChange }: LocationPickerProps) {
  const [preferredMode, setPreferredMode] = useState<"saved" | "new">(savedLocations.length > 0 ? "saved" : "new");
  const draft = useRef<LocationData>(value.locationId ? emptyAddress : value);
  const mode = savedLocations.length > 0 ? preferredMode : "new";

  function switchMode(next: "saved" | "new") {
    if (next === mode) return;
    setPreferredMode(next);
    if (next === "saved") {
      draft.current = value;
      onChange(emptyAddress);
    } else {
      onChange(draft.current);
    }
  }

  return (
    <div className={styles.location}>
      {savedLocations.length > 0 && (
        <div className={styles.locationModes} role="group" aria-label="Address type">
          <button type="button" onClick={() => switchMode("saved")} aria-pressed={mode === "saved"}>Saved addresses</button>
          <button type="button" onClick={() => switchMode("new")} aria-pressed={mode === "new"}>New address</button>
        </div>
      )}

      {mode === "saved" ? (
        <fieldset className={styles.saved}>
          <legend className={styles.label}>Choose an address</legend>
          {savedLocations.map((item) => (
            <label key={item.id} className={styles.savedAddress}>
              <input type="radio" name="request-address" checked={value.locationId === item.id} onChange={() => onChange({
                ...emptyAddress,
                locationId: item.id,
                addressLine1: item.address_line1,
                area: item.area ?? "",
                city: item.city ?? "",
              })} />
              <span>
                <strong>{item.label || item.address_line1}</strong>
                <span>{[item.label ? item.address_line1 : "", item.area, item.city].filter(Boolean).join(", ")}</span>
              </span>
            </label>
          ))}
        </fieldset>
      ) : (
        <div className={styles.address}>
          <label htmlFor="loc-address">Address or building name
            <input id="loc-address" autoComplete="address-line1" required value={value.addressLine1}
              onChange={(event) => onChange({ ...value, locationId: undefined, addressLine1: event.target.value })} />
          </label>
          <div className={styles.dateFields}>
            <label htmlFor="loc-city">City or town
              <input id="loc-city" autoComplete="address-level2" list="booking-towns" required value={value.city}
                onChange={(event) => onChange({ ...value, city: event.target.value })} />
              <datalist id="booking-towns">{townNames.map((name) => <option key={name} value={name} />)}</datalist>
            </label>
            <label htmlFor="loc-area">Estate or neighbourhood <span>(optional)</span>
              <input id="loc-area" list="booking-areas" value={value.area} onChange={(event) => onChange({ ...value, area: event.target.value })} />
              <datalist id="booking-areas">{marketplaceAreaNames.map((area) => <option key={area} value={area} />)}</datalist>
            </label>
          </div>
          <details className={styles.optionalAddress}>
            <summary>Unit, access and address type</summary>
            <div className={styles.address}>
              <label htmlFor="loc-address2">Floor or unit <span>(optional)</span>
                <input id="loc-address2" autoComplete="address-line2" value={value.addressLine2} onChange={(event) => onChange({ ...value, addressLine2: event.target.value })} />
              </label>
              <label htmlFor="loc-type">Address type <span>(optional)</span>
                <select id="loc-type" value={value.locationType} onChange={(event) => onChange({ ...value, locationType: event.target.value as LocationData["locationType"] })}>
                  <option value="">Select a type</option>
                  <option value="home">Home</option>
                  <option value="office">Office</option>
                  <option value="public_place">Public place</option>
                  <option value="other">Other</option>
                </select>
              </label>
              <label htmlFor="loc-access">Access instructions <span>(optional)</span>
                <textarea id="loc-access" rows={2} value={value.accessNotes} placeholder="For example, use the side entrance."
                  onChange={(event) => onChange({ ...value, accessNotes: event.target.value })} />
              </label>
            </div>
          </details>
          <label className={styles.checkbox}>
            <input type="checkbox" checked={value.saveLocation} onChange={(event) => onChange({ ...value, saveLocation: event.target.checked })} />
            Save this address for future requests
          </label>
          {value.saveLocation && (
            <label htmlFor="loc-label">Address label <span>(optional)</span>
              <input id="loc-label" value={value.locationLabel} placeholder="Home or office" onChange={(event) => onChange({ ...value, locationLabel: event.target.value })} />
            </label>
          )}
        </div>
      )}
    </div>
  );
}
