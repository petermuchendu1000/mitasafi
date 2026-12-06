"use server";

import { z } from "zod";
import { requireAdmin } from "@/lib/identity/require-admin";
import { createAdminClient } from "@/lib/supabase/admin";
import type { Tables } from "@/types/database";

const filters = z.object({
  status: z.enum([
    "active",
    "open",
    "investigating",
    "resolved",
    "closed",
    "follow-up",
    "refund-review",
    "all",
  ]),
  priority: z.enum(["all", "urgent"]),
  page: z.number().int().min(1).max(1_000_000),
  pageSize: z.number().int().min(1).max(100),
  reference: z.string().uuid().optional(),
});

export type AdminDisputeQueueFilters = z.infer<typeof filters>;

export type AdminDisputeQueueItem = {
  id: string;
  bookingId: string;
  bookingStatus: Tables<"bookings">["status"] | null;
  serviceName: string | null;
  customerName: string | null;
  providerName: string | null;
  disputeType: string;
  severity: Tables<"booking_disputes">["severity"];
  status: string | null;
  refundStatus: Tables<"booking_disputes">["refund_status"];
  createdAt: string | null;
};

type QueueResult = {
  data: AdminDisputeQueueItem[];
  total: number;
  error: string | null;
};

const failed = { data: [], total: 0, error: "Couldn’t load disputes." };

export async function listAdminDisputes(
  input: AdminDisputeQueueFilters,
): Promise<QueueResult> {
  const criteria = filters.safeParse(input);
  if (!criteria.success) return failed;

  try {
    const { error: authError } = await requireAdmin();
    if (authError) return failed;

    const { status, priority, reference, page, pageSize } = criteria.data;
    const start = (page - 1) * pageSize;
    const selection = createAdminClient()
      .from("booking_disputes")
      .select(
        "id, booking_id, dispute_type, severity, status, refund_status, created_at, booking:bookings!booking_disputes_booking_id_fkey!inner(status, service:services!bookings_service_id_fkey(name), customer:profiles!bookings_customer_id_fkey(full_name), provider:service_providers!bookings_provider_id_fkey(business_name))",
        { count: "exact" },
      );

    if (status === "active") {
      selection.in("status", ["open", "investigating"]);
    } else if (status === "follow-up") {
      selection
        .in("status", ["resolved", "closed"])
        .eq("booking.status", "disputed");
    } else if (status === "refund-review") {
      selection.in("refund_status", ["pending", "approved"]);
    } else if (status !== "all") {
      selection.eq("status", status);
    }

    if (reference) {
      selection.or("id.eq." + reference + ",booking_id.eq." + reference);
    }
    if (priority === "urgent") {
      selection.or("severity.eq.high,dispute_type.eq.safety");
    }

    const oldestFirst =
      status !== "all" && status !== "resolved" && status !== "closed";
    const { data, count, error } = await selection
      .order("created_at", { ascending: oldestFirst, nullsFirst: false })
      .order("id", { ascending: oldestFirst })
      .range(start, start + pageSize - 1);

    if (error) {
      if (error.code === "PGRST103" && page > 1) {
        const firstPage = await listAdminDisputes({
          ...criteria.data,
          page: 1,
        });
        return { ...firstPage, data: [] };
      }
      console.error("[Admin disputes] Queue read failed:", error.code);
      return failed;
    }

    if (count === null) return failed;

    return {
      data: (data ?? []).map((item) => ({
        id: item.id,
        bookingId: item.booking_id,
        bookingStatus: item.booking?.status ?? null,
        serviceName: item.booking?.service?.name?.trim() || null,
        customerName: item.booking?.customer?.full_name?.trim() || null,
        providerName: item.booking?.provider?.business_name?.trim() || null,
        disputeType: item.dispute_type,
        severity: item.severity,
        status: item.status,
        refundStatus: item.refund_status,
        createdAt: item.created_at,
      })),
      total: count,
      error: null,
    };
  } catch {
    return failed;
  }
}
