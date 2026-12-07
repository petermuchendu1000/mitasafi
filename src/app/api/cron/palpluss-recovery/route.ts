import { recoverPalplussDeliveries } from "@/lib/payments/palpluss-deliveries";
import { getPalplussCollectionConfig } from "@/lib/payments/palpluss";
import { recoverPalplussRent } from "@/lib/payments/palpluss-rent";
import { authorizeCronRequest } from "@/lib/security/cron-auth";
import { recoverBookingPalplussCollections } from "@/lib/services/palpluss-booking-collections";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!authorizeCronRequest(request.headers).authorized)
    return Response.json({ success: false }, { status: 401 });
  const config = getPalplussCollectionConfig();
  if (!config)
    return Response.json(
      { success: false, error: "Payment configuration unavailable." },
      { status: 503 },
    );
  try {
    const deliveries = await recoverPalplussDeliveries(config);
    const [rent, bookings] = await Promise.all([
      recoverPalplussRent(config),
      recoverBookingPalplussCollections(config),
    ]);
    const success = Boolean(deliveries && rent && bookings);
    return Response.json(
      { success, deliveries, rent, bookings },
      { status: success ? 200 : 503 },
    );
  } catch {
    return Response.json(
      { success: false, error: "Payment recovery unavailable." },
      { status: 503 },
    );
  }
}
