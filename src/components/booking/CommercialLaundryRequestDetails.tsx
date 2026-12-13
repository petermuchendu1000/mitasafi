import { formatWeeklyLaundryWindow } from "@/lib/booking/weekly-laundry";
import type { CommercialLaundryRequest } from "@/lib/services/commercial-laundry";
import { commercialLaundryCadenceLabels } from "@/lib/services/commercial-laundry-model";

const quantity = new Intl.NumberFormat("en-KE", { maximumFractionDigits: 2 });

export function CommercialLaundryRequestDetails({
  request,
  site,
  className = "grid gap-3 text-sm sm:grid-cols-2",
}: {
  request: CommercialLaundryRequest;
  site?: string | null;
  className?: string;
}) {
  return (
    <dl className={className} aria-label="Commercial laundry first batch">
      {site && (
        <div>
          <dt>Business site</dt>
          <dd className="[overflow-wrap:anywhere]">{site}</dd>
        </div>
      )}
      <div>
        <dt>Planned cadence</dt>
        <dd>{commercialLaundryCadenceLabels[request.cadence]}</dd>
      </div>
      <div>
        <dt>Estimated first batch</dt>
        <dd>
          {quantity.format(request.quantity)}{" "}
          {request.quantityUnit === "pieces" && request.quantity === 1
            ? "piece"
            : request.quantityUnit}
        </dd>
      </div>
      <div>
        <dt>Preferred pickup</dt>
        <dd>
          {formatWeeklyLaundryWindow(request.pickupStart, request.pickupEnd)}
        </dd>
      </div>
      <div>
        <dt>Preferred return</dt>
        <dd>
          {formatWeeklyLaundryWindow(request.returnStart, request.returnEnd)}
        </dd>
      </div>
      {request.description && (
        <div>
          <dt>Items and requirements</dt>
          <dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">
            {request.description}
          </dd>
        </div>
      )}
    </dl>
  );
}
