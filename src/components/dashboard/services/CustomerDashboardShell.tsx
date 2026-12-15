/**
 * CustomerDashboardShell Component
 *
 * Client component that provides the dashboard UI shell with sidebar
 * and header for service customers (tenants). Mirrors the provider
 * dashboard shell (ProviderDashboardShell) for consistency.
 *
 * Features:
 * - Responsive sidebar navigation (collapsible on mobile)
 * - Profile dropdown with role switching
 * - Notification bell with unread count
 * - Active link highlighting
 * - Mobile hamburger menu
 */

"use client";

import {
  useState,
  useRef,
  useEffect,
  type MouseEvent as ReactMouseEvent,
  type Ref,
} from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { homeFont } from "@/components/landing/home-font";
import workspace from "@/app/dashboard/workspace.module.css";
import {
  customerServicesOverviewPath,
  tenantHomePath,
} from "@/lib/tenant/account-link";
import { Logo } from "@/components/ui";
import { ToastProvider } from "@/components/ui";
import { NotificationCenter } from "@/components/shared/NotificationCenter";
import {
  LayoutDashboard,
  Home,
  FileText,
  Briefcase,
  Heart,
  MessageSquare,
  Search,
  Star,
  User,
  Settings,
  LogOut,
  Menu,
  X,
  ChevronDown,
  Bell,
} from "lucide-react";

// =============================================================================
// TYPES
// =============================================================================

export interface CustomerShellProfile {
  userId: string;
  name: string;
  email: string;
  avatarUrl: string | null;
  unreadMessageCount: number;
}

interface CustomerDashboardShellProps {
  children: React.ReactNode;
  profile: CustomerShellProfile;
}

// =============================================================================
// NAV ITEMS
// =============================================================================

const navItems = [
  {
    label: "Services",
    href: customerServicesOverviewPath,
    icon: LayoutDashboard,
    exact: true,
    activePath: "/dashboard",
  },
  {
    label: "My Home",
    href: tenantHomePath,
    icon: Home,
  },
  {
    label: "Rental applications",
    href: "/dashboard/applications",
    icon: FileText,
  },
  {
    label: "My Bookings",
    href: "/dashboard/bookings",
    icon: Briefcase,
  },
  {
    label: "Messages",
    href: "/dashboard/bookings/messages",
    icon: MessageSquare,
    badgeKey: "unreadMessageCount" as const,
  },
  {
    label: "Saved Providers",
    href: "/dashboard/saved-providers",
    icon: Heart,
  },
  {
    label: "My Reviews",
    href: "/dashboard/reviews",
    icon: Star,
  },
  {
    label: "Notifications",
    href: "/dashboard/notifications",
    icon: Bell,
  },
  {
    label: "Browse Services",
    href: "/services/browse",
    icon: Search,
    external: true,
  },
];

const menuId = "customer-account-sidebar";
const desktopWidth = "(min-width: 768px)";

export function CustomerDashboardShell({
  children,
  profile,
}: CustomerDashboardShellProps) {
  const pathname = usePathname() ?? "/dashboard";
  const currentItem = [...navItems].reverse().find((item) => {
    const path = item.activePath ?? item.href;
    return (
      pathname === path || (!item.exact && pathname.startsWith(path + "/"))
    );
  });
  const modal = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const focusMain = useRef(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (modal.current?.open) {
      focusMain.current = true;
      modal.current.close();
    }
  }, [pathname]);

  useEffect(() => {
    const desktop = window.matchMedia(desktopWidth);
    function handleResize(event: MediaQueryListEvent) {
      if (!event.matches || !modal.current?.open) return;
      focusMain.current = true;
      modal.current.close();
    }
    desktop.addEventListener("change", handleResize);
    return () => desktop.removeEventListener("change", handleResize);
  }, []);

  function closeForNavigation(event: ReactMouseEvent<HTMLAnchorElement>) {
    if (
      !modal.current?.open ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    focusMain.current = true;
    modal.current.close();
  }

  return (
    <ToastProvider>
      <div className={`${homeFont.variable} ${workspace.shell}`}>
        <a href="#customer-content" className={workspace.skip}>
          Skip to content
        </a>
        <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-[var(--workspace-line)] bg-white md:flex">
          <AccountNavigation
            profile={profile}
            pathname={pathname}
            currentItem={currentItem}
          />
        </aside>

        <dialog
          id={menuId}
          ref={modal}
          aria-label="Account menu"
          className={workspace.dialog}
          onCancel={(event) => {
            event.preventDefault();
            modal.current?.close();
          }}
          onClick={(event) => {
            if (event.currentTarget === event.target) modal.current?.close();
          }}
          onClose={(event) => {
            if (event.currentTarget.open) return;
            setOpen(false);
            (focusMain.current ? main.current : opener.current)?.focus({
              preventScroll: true,
            });
            focusMain.current = false;
          }}
        >
          <AccountNavigation
            profile={profile}
            pathname={pathname}
            currentItem={currentItem}
            onNavigate={closeForNavigation}
            closeButton={closeButton}
            onClose={() => modal.current?.close()}
          />
        </dialog>

        <div className="min-w-0 md:ml-64">
          <header className={`sticky top-0 z-30 border-b ${workspace.topBar}`}>
            <div className="flex min-h-16 items-center justify-between gap-2 px-4 sm:px-6">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  ref={opener}
                  type="button"
                  onClick={() => {
                    if (!modal.current || modal.current.open) return;
                    modal.current.showModal();
                    setOpen(true);
                    closeButton.current?.focus();
                  }}
                  className="grid min-h-11 min-w-11 shrink-0 place-items-center rounded-md border border-[var(--workspace-line)] text-[var(--workspace-ink)] hover:bg-[var(--workspace-soft)] md:hidden"
                  aria-label="Open menu"
                  aria-controls={menuId}
                  aria-expanded={open}
                  aria-haspopup="dialog"
                >
                  <Menu size={20} aria-hidden="true" />
                </button>
                <Link
                  href="/dashboard"
                  aria-label="MitaSafi dashboard"
                  className="inline-flex min-h-11 min-w-0 items-center md:hidden"
                >
                  <Logo
                    variant="full"
                    color="teal"
                    size="xs"
                    className="max-w-full"
                  />
                </Link>
                <span className={`hidden md:inline ${workspace.topTitle}`}>
                  {currentItem?.label ?? "My account"}
                </span>
              </div>
              <NotificationCenter />
            </div>
          </header>
          <main
            id="customer-content"
            tabIndex={-1}
            ref={main}
            className={workspace.main}
          >
            {children}
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}

function AccountNavigation({
  profile,
  pathname,
  currentItem,
  onNavigate,
  closeButton,
  onClose,
}: {
  profile: CustomerShellProfile;
  pathname: string;
  currentItem?: (typeof navItems)[number];
  onNavigate?: (event: ReactMouseEvent<HTMLAnchorElement>) => void;
  closeButton?: Ref<HTMLButtonElement>;
  onClose?: () => void;
}) {
  const [profileOpen, setProfileOpen] = useState(false);
  const profileMenu = useRef<HTMLDivElement>(null);
  const profileToggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!profileOpen) return;
    function dismissProfile(event: MouseEvent) {
      if (!profileMenu.current?.contains(event.target as Node))
        setProfileOpen(false);
    }
    document.addEventListener("mousedown", dismissProfile);
    return () => document.removeEventListener("mousedown", dismissProfile);
  }, [profileOpen]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-16 shrink-0 items-center justify-between gap-2 border-b border-[var(--workspace-line)] px-4">
        <Link
          href="/dashboard"
          onClick={onNavigate}
          aria-label="MitaSafi dashboard"
          className="inline-flex min-h-11 items-center"
        >
          <Logo variant="full" color="teal" size="sm" />
        </Link>
        {onClose && (
          <button
            type="button"
            ref={closeButton}
            onClick={onClose}
            aria-label="Close menu"
            className="grid min-h-11 min-w-11 place-items-center rounded-md text-[var(--workspace-ink)] hover:bg-[var(--workspace-soft)]"
          >
            <X size={20} aria-hidden="true" />
          </button>
        )}
      </div>
      <nav
        aria-label="Account navigation"
        className="min-h-0 flex-1 space-y-1 overflow-y-auto overscroll-contain p-3"
      >
        {navItems.map((item) => {
          const isCurrent = currentItem === item;
          const isExact = pathname === (item.activePath ?? item.href);
          const count = item.badgeKey ? profile[item.badgeKey] : 0;
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              onClick={onNavigate}
              aria-current={
                isCurrent ? (isExact ? "page" : "location") : undefined
              }
              className={cn(
                "flex min-h-11 items-center gap-3 rounded-md px-3 py-1.5 text-sm font-semibold",
                isCurrent
                  ? "bg-[var(--workspace-soft)] text-[var(--workspace-accent)]"
                  : "text-[var(--workspace-muted)] hover:bg-[var(--workspace-canvas)] hover:text-[var(--workspace-ink)]",
              )}
            >
              <Icon size={18} className="shrink-0" aria-hidden="true" />
              <span className="flex-1">{item.label}</span>
              {count > 0 && (
                <span className="text-sm font-semibold tabular-nums">
                  <span className="sr-only">{count} unread</span>
                  <span aria-hidden="true">{count > 99 ? "99+" : count}</span>
                </span>
              )}
            </Link>
          );
        })}
      </nav>
      <div
        className="relative shrink-0 border-t border-[var(--workspace-line)] px-3 py-2"
        ref={profileMenu}
        onKeyDown={(event) => {
          if (event.key === "Escape" && profileOpen) {
            event.preventDefault();
            event.stopPropagation();
            setProfileOpen(false);
            profileToggle.current?.focus();
          }
        }}
      >
        <button
          type="button"
          ref={profileToggle}
          aria-expanded={profileOpen}
          onClick={() => setProfileOpen(!profileOpen)}
          className="flex min-h-11 w-full items-center gap-2 rounded-md p-2 text-left hover:bg-[var(--workspace-soft)]"
        >
          <span className="grid h-9 w-9 shrink-0 place-items-center overflow-hidden rounded-full bg-[var(--workspace-soft)] text-sm font-bold text-[var(--workspace-accent)]">
            {profile.avatarUrl ? (
              <Image
                src={profile.avatarUrl}
                alt=""
                width={36}
                height={36}
                unoptimized
                className="h-full w-full object-cover"
              />
            ) : (
              profile.name.charAt(0).toUpperCase()
            )}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-semibold">
              {profile.name}
            </span>
            <span className="block truncate text-xs text-[var(--workspace-muted)]">
              {profile.email}
            </span>
          </span>
          <ChevronDown size={16} aria-hidden="true" />
        </button>
        {profileOpen && (
          <div className="absolute inset-x-3 bottom-full z-10 border border-[var(--workspace-line)] bg-white p-1">
            {[
              { label: "My Profile", href: "/dashboard/profile", icon: User },
              {
                label: "Settings",
                href: "/dashboard/settings",
                icon: Settings,
              },
            ].map(({ label, href, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onClick={(event) => {
                  setProfileOpen(false);
                  onNavigate?.(event);
                }}
                className="flex min-h-11 items-center gap-3 px-3 text-sm text-[var(--workspace-ink)] hover:bg-[var(--workspace-soft)]"
              >
                <Icon size={17} aria-hidden="true" /> {label}
              </Link>
            ))}
            {/* Sign out posts. As a Link it was prefetched and ended the
                session as soon as this menu rendered. */}
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                className="flex min-h-11 w-full items-center gap-3 px-3 text-sm text-[var(--workspace-ink)] hover:bg-[var(--workspace-soft)]"
              >
                <LogOut size={17} aria-hidden="true" /> Sign out
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
}
