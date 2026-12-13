import { formatWeeklyLaundryWindow } from "@/lib/booking/weekly-laundry";
import type { WeeklyLaundryBooking } from "@/lib/services/weekly-laundry";

const weight = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });

export function WeeklyLaundryVisitDetails({
  visit,
  className = "grid gap-3 text-sm sm:grid-cols-2",
}: {
  visit: WeeklyLaundryBooking;
  className?: string;
}) {
  return (
    <dl className={className} aria-label="Requested weekly laundry details">
      <div>
        <dt>Weekly laundry</dt>
        <dd>
          Visit {visit.occurrence} of {visit.occurrence_count}
        </dd>
      </div>
      <div>
        <dt>Requested pickup</dt>
        <dd>
          {formatWeeklyLaundryWindow(visit.pickup_start, visit.pickup_end)}
        </dd>
      </div>
      <div>
        <dt>Requested return</dt>
        <dd>
          {formatWeeklyLaundryWindow(visit.return_start, visit.return_end)}
        </dd>
      </div>
      <div>
        <dt>Estimated load</dt>
        <dd>{weight.format(visit.quantity)} kg</dd>
      </div>
      <div>
        <dt>Items</dt>
        <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
          {visit.item_description}
        </dd>
      </div>
    </dl>
  );
}
