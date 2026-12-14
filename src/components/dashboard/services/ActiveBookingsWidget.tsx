/**
 * ActiveBookingsWidget
 *
 * Displays up to 3 active service bookings with status, provider name,
 * and a contextual next-action CTA. Renders as a clean card list.
 */

"use client";

import Link from "next/link";
import Image from "next/image";
import { ChevronRight, Clock, MapPin, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ActiveBooking } from "@/lib/services/dashboard";
import { getBookingStatusConfig } from "@/lib/constants/booking";
import type { BookingStatus } from "@/types/bookings";

interface ActiveBookingsWidgetProps {
  bookings: ActiveBooking[];
  totalCount: number;
}

/** Get the recommended next action for a booking based on its status */
function getNextAction(status: string): { label: string; emphasis: boolean } {
  switch (status) {
    case "submitted":
    case "provider_viewed":
      return { label: "Awaiting provider response", emphasis: false };
    case "quote_pending":
      return { label: "Quote being prepared", emphasis: false };
    case "quote_sent":
      return { label: "Review quote", emphasis: true };
    case "quote_accepted":
    case "confirmed":
      return { label: "Confirmed — awaiting schedule", emphasis: false };
    case "scheduled":
      return { label: "Scheduled", emphasis: false };
    case "in_progress":
      return { label: "In progress", emphasis: true };
    case "partially_completed":
    case "requires_followup":
      return { label: "Needs attention", emphasis: true };
    case "rework_required":
      return { label: "Rework requested", emphasis: true };
    case "payment_pending":
      return { label: "Payment required", emphasis: true };
    case "payment_failed":
      return { label: "Payment failed — retry", emphasis: true };
    default:
      return { label: "View details", emphasis: false };
  }
}

/** Format scheduled time relative to now */
function formatScheduledTime(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const date = new Date(isoDate);
  const now = new Date();
  const diffMs = date.getTime() - now.getTime();
  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (diffDays < 0) return "Overdue";
  if (diffDays === 0) {
    return date.toLocaleTimeString("en-KE", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  if (diffDays === 1) return "Tomorrow";
  if (diffDays < 7) {
    return date.toLocaleDateString("en-KE", { weekday: "short" });
  }
  return date.toLocaleDateString("en-KE", {
    month: "short",
    day: "numeric",
  });
}

export function ActiveBookingsWidget({
  bookings,
  totalCount,
}: ActiveBookingsWidgetProps) {
  if (bookings.length === 0) {
    return (
      <div className="min-w-0 border-y border-gray-200 bg-white p-6">
        <h2 className="text-lg font-semibold text-gray-900 mb-4">Active bookings</h2>
        <div className="text-center py-6">
          <p className="text-sm text-gray-500 mb-3">No active bookings</p>
          <Link
            href="/services/browse"
            className="text-sm font-medium text-brand-600 hover:text-brand-700 transition-colors"
          >
            Browse services
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-w-0 border-y border-gray-200 bg-white">
      <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
        <h2 className="text-lg font-semibold text-gray-900">Active bookings</h2>
        {totalCount > 3 && (
          <Link
            href="/dashboard/bookings?tab=active"
            className="text-sm text-gray-500 hover:text-gray-900 transition-colors"
          >
            View all ({totalCount})
          </Link>
        )}
      </div>

      <div className="divide-y divide-gray-100">
        {bookings.map((booking) => {
          const statusConfig = getBookingStatusConfig(
            booking.status as BookingStatus
          );
          const nextAction = getNextAction(booking.status);
          const scheduledTime = formatScheduledTime(booking.scheduled_start);

          return (
            <Link
              key={booking.id}
              href={`/dashboard/bookings/${booking.id}`}
              className="flex items-start gap-4 px-5 py-4 hover:bg-gray-50 transition-colors group"
            >
              {/* Provider avatar */}
              <div className="relative w-10 h-10 bg-gray-100 rounded-full flex items-center justify-center flex-shrink-0">
                {booking.provider_photo_url ? (
                  <Image
                    src={booking.provider_photo_url}
                    width={40}
                    height={40}
                    unoptimized
                    alt={booking.provider_name}
                    className="w-10 h-10 rounded-full object-cover"
                  />
                ) : (
                  <span className="text-gray-500 font-semibold text-sm">
                    {booking.provider_name.charAt(0).toUpperCase()}
                  </span>
                )}
                {booking.booking_flow_type === "emergency" && (
                  <div className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 rounded-full flex items-center justify-center">
                    <Zap className="w-3 h-3 text-white" />
                  </div>
                )}
              </div>

              {/* Content */}
              <div className="flex-1 min-w-0">
                <div className="mb-0.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                  <p className="min-w-0 break-words text-sm font-semibold text-gray-900">
                    {booking.service_name}
                  </p>
                  <span className="text-sm text-[var(--workspace-muted)]">
                    {statusConfig.label}
                  </span>
                </div>
                <p className="text-sm text-gray-500 truncate">
                  {booking.provider_name}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
                  {booking.location_summary && (
                    <span className="flex items-center gap-1 text-sm text-gray-600">
                      <MapPin className="w-3 h-3" />
                      {booking.location_summary}
                    </span>
                  )}
                  {scheduledTime && (
                    <span className="flex items-center gap-1 text-sm text-gray-600">
                      <Clock className="w-3 h-3" />
                      {scheduledTime}
                    </span>
                  )}
                </div>
                {/* Next action */}
                <p
                  className={cn(
                    "mt-1.5 text-sm",
                    nextAction.emphasis
                      ? "font-semibold text-[var(--workspace-accent)]"
                      : "text-[var(--workspace-muted)]"
                  )}
                >
                  {nextAction.label}
                </p>
              </div>

              {/* Chevron */}
              <ChevronRight className="w-5 h-5 text-gray-300 flex-shrink-0 mt-1 group-hover:text-gray-500 transition-colors" />
            </Link>
          );
        })}
      </div>
    </div>
  );
}
