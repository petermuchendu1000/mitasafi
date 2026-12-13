import styles from "./BookingRequestForm.module.css";

export type WindowFields = { date: string; start: string; end: string };

export function LaundryWindowFields({
  name,
  value,
  minDate,
  onChange,
}: {
  name: "Pickup" | "Return";
  value: WindowFields;
  minDate: string;
  onChange: (value: WindowFields) => void;
}) {
  return (
    <fieldset className={styles.laundryWindow}>
      <legend className={styles.label}>{name} window</legend>
      <div className={styles.dateFields}>
        <label>{name} date
          <input type="date" value={value.date} min={minDate}
            onChange={(event) => onChange({ ...value, date: event.target.value })} />
        </label>
        <label>{name} starts
          <input type="time" value={value.start}
            onChange={(event) => onChange({ ...value, start: event.target.value })} />
        </label>
        <label>{name} ends
          <input type="time" value={value.end}
            onChange={(event) => onChange({ ...value, end: event.target.value })} />
        </label>
      </div>
    </fieldset>
  );
}
