/**
 * QuickActions
 *
 * A row of quick-action buttons for the customer dashboard home.
 * Browse Services, My Bookings, Messages (with unread count), Saved Providers.
 */

import Link from "next/link";
import {
  Search,
  Briefcase,
  MessageSquare,
  Heart,
} from "lucide-react";
import workspace from "@/app/dashboard/workspace.module.css";

interface QuickActionsProps {
  unreadMessageCount: number;
  savedProvidersCount: number;
  activeBookingsCount: number;
}

const actions = [
  {
    label: "Browse services",
    href: "/services/browse",
    icon: Search,
    countKey: null,
  },
  {
    label: "My bookings",
    href: "/dashboard/bookings",
    icon: Briefcase,
    countKey: "activeBookingsCount" as const,
  },
  {
    label: "Messages",
    href: "/dashboard/bookings/messages",
    icon: MessageSquare,
    countKey: "unreadMessageCount" as const,
  },
  {
    label: "Saved providers",
    href: "/dashboard/saved-providers",
    icon: Heart,
    countKey: "savedProvidersCount" as const,
  },
] as const;

export function QuickActions({
  unreadMessageCount,
  savedProvidersCount,
  activeBookingsCount,
}: QuickActionsProps) {
  const counts = {
    unreadMessageCount,
    savedProvidersCount,
    activeBookingsCount,
  };

  return (
    <nav className={workspace.divided} aria-label="Service shortcuts">
      {actions.map((action) => {
        const ActionIcon = action.icon;
        const count = action.countKey ? counts[action.countKey] ?? 0 : 0;

        return (
          <Link
            key={action.href}
            href={action.href}
            className="flex min-h-14 flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-[var(--workspace-ink)]"
          >
            <ActionIcon size={18} className="shrink-0 text-[var(--workspace-accent)]" aria-hidden="true" />
            <span className="min-w-0 text-sm">
              {action.label}
            </span>
            {count > 0 && (
              <span className="text-sm tabular-nums text-[var(--workspace-muted)]">{count}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
