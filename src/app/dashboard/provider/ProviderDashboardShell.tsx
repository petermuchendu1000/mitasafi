/**
 * ProviderDashboardShell Component
 *
 * Client component wrapper that provides the dashboard UI shell
 * with sidebar and header for service providers.
 */

"use client";

import {
  useState,
  useCallback,
  useRef,
  useEffect,
  useLayoutEffect,
  useId,
  useTransition,
  type Ref,
} from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import { homeFont } from "@/components/landing/home-font";
import workspace from "../workspace.module.css";
import type { Notification } from "@/hooks/useNotifications";
import { Logo } from "@/components/ui";
import { ToastProvider, useToast } from "@/components/ui";
import { NotificationCenter } from "@/components/shared/NotificationCenter";
import { reactivateProviderAccount } from "./settings/actions";
import {
  Wrench,
  LayoutDashboard,
  Briefcase,
  DollarSign,
  Star,
  Settings,
  User,
  Eye,
  LogOut,
  Menu,
  X,
  MessageSquare,
  Calendar,
  FileText,
  ChevronDown,
  BadgeCheck,
  AlertTriangle,
  Loader2,
  BarChart3,
} from "lucide-react";
import type { ProviderSidebarProfile } from "./layout";

interface ProviderDashboardShellProps {
  children: React.ReactNode;
  profile: ProviderSidebarProfile;
}

const navItems = [
  {
    label: "Dashboard",
    href: "/dashboard/provider",
    icon: LayoutDashboard,
  },
  {
    label: "Jobs",
    href: "/dashboard/provider/jobs",
    icon: Briefcase,
  },
  {
    label: "Messages",
    href: "/dashboard/provider/messages",
    icon: MessageSquare,
    badgeKey: "unreadMessageCount" as const,
  },
  {
    label: "My Services",
    href: "/dashboard/provider/services",
    icon: Wrench,
  },
  {
    label: "Earnings",
    href: "/dashboard/provider/earnings",
    icon: DollarSign,
  },
  {
    label: "Analytics",
    href: "/dashboard/provider/analytics",
    icon: BarChart3,
  },
  {
    label: "Reviews",
    href: "/dashboard/provider/reviews",
    icon: Star,
  },
  {
    label: "Availability",
    href: "/dashboard/provider/availability",
    icon: Calendar,
  },
  {
    label: "Quotes",
    href: "/dashboard/provider/quotes",
    icon: FileText,
  },
  {
    label: "Calendar",
    href: "/dashboard/provider/calendar",
    icon: Calendar,
  },
];

const PROVIDER_DESKTOP = "(min-width: 768px)";

export function ProviderDashboardShell({
  children,
  profile,
}: ProviderDashboardShellProps) {
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const pathname = usePathname();
  const router = useRouter();
  const mobileMenu = useRef<HTMLDialogElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menuClose = useRef<HTMLButtonElement>(null);
  const desktopSidebar = useRef<HTMLElement>(null);

  function refreshBookingView({ type }: Notification) {
    if (
      type === "booking_new" &&
      (pathname === "/dashboard/provider" ||
        pathname === "/dashboard/provider/jobs")
    ) {
      router.refresh();
    }

    if (
      (type === "verification_approved" || type === "verification_rejected") &&
      /^\/dashboard\/provider\/jobs\/[^/]+$/.test(pathname)
    ) {
      router.refresh();
    }
  }

  const closeMobileMenu = useCallback(() => {
    if (mobileMenu.current?.open) mobileMenu.current.close();
  }, []);

  // A layout can survive a client navigation, including browser Back and Forward.
  useEffect(() => {
    closeMobileMenu();
  }, [closeMobileMenu, pathname]);

  useLayoutEffect(() => {
    const menu = mobileMenu.current;
    if (!isMobileMenuOpen || !menu) return;

    menu.showModal();
    menuClose.current?.focus({ preventScroll: true });

    const rootStyle = document.documentElement.style;
    const previousOverflow = rootStyle.overflow;
    rootStyle.overflow = "hidden";

    return () => {
      if (menu.open) menu.close();
      rootStyle.overflow = previousOverflow;
    };
  }, [isMobileMenuOpen]);

  useEffect(() => {
    const viewport = window.matchMedia(PROVIDER_DESKTOP);
    function handleViewportChange(event: MediaQueryListEvent) {
      if (event.matches && mobileMenu.current?.open) {
        closeMobileMenu();
        const sidebar = desktopSidebar.current;
        const activeLink =
          sidebar?.querySelector<HTMLAnchorElement>("[aria-current]");
        (activeLink ?? sidebar?.querySelector("a"))?.focus({
          preventScroll: true,
        });
      } else if (
        !event.matches &&
        desktopSidebar.current?.contains(document.activeElement)
      ) {
        menuTrigger.current?.focus({ preventScroll: true });
      }
    }
    viewport.addEventListener("change", handleViewportChange);
    return () => viewport.removeEventListener("change", handleViewportChange);
  }, [closeMobileMenu]);

  return (
    <ToastProvider>
      <div className={`${homeFont.variable} ${workspace.shell}`}>
        <a className={workspace.skip} href="#provider-content">
          Skip to content
        </a>
        <aside
          ref={desktopSidebar}
          className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-[var(--workspace-line)] bg-white md:flex"
        >
          <ProviderNavigation
            key={pathname}
            pathname={pathname}
            profile={profile}
          />
        </aside>

        <dialog
          id="provider-menu"
          ref={mobileMenu}
          aria-label="Provider menu"
          onClose={(event) => {
            if (event.currentTarget.open) return;
            setIsMobileMenuOpen(false);
            if (!window.matchMedia(PROVIDER_DESKTOP).matches) {
              menuTrigger.current?.focus({ preventScroll: true });
            }
          }}
          onCancel={(event) => {
            event.preventDefault();
            closeMobileMenu();
          }}
          onClick={(event) => {
            if (event.target === event.currentTarget) closeMobileMenu();
          }}
          className={`${workspace.dialog} open:flex open:flex-col md:open:hidden`}
        >
          {isMobileMenuOpen && (
            <ProviderNavigation
              key={pathname}
              pathname={pathname}
              profile={profile}
              closeMenu={closeMobileMenu}
              closeButton={menuClose}
            />
          )}
        </dialog>

        {/* Main content area */}
        <div className="min-w-0 md:ml-64">
          {/* Header */}
          <header
            className={`${workspace.topBar} sticky top-0 z-30 flex h-16 items-center justify-between border-b px-4 lg:px-6`}
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <button
                type="button"
                ref={menuTrigger}
                onClick={() => setIsMobileMenuOpen(true)}
                aria-label="Open menu"
                aria-expanded={isMobileMenuOpen}
                aria-haspopup="dialog"
                aria-controls="provider-menu"
                className="grid min-h-[44px] min-w-[44px] shrink-0 place-items-center rounded-lg text-gray-600 hover:bg-gray-100 md:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
              <Link
                href="/dashboard/provider"
                aria-label="MitaSafi provider dashboard"
                className="inline-flex min-h-[44px] items-center rounded-md md:hidden"
              >
                <Logo
                  variant="full"
                  color="teal"
                  size="sm"
                  className="max-w-full"
                />
              </Link>
              <div className="flex items-center gap-2">
                <span className={`${workspace.topTitle} hidden md:block`}>
                  Provider workspace
                </span>
                {profile.isVerified && (
                  <span className="hidden items-center gap-1 text-sm font-semibold text-[var(--workspace-accent)] md:inline-flex">
                    <BadgeCheck className="w-3.5 h-3.5" />
                    Verified
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <Link
                href="/dashboard/provider/messages"
                aria-label={
                  profile.unreadMessageCount > 0
                    ? `Messages, ${profile.unreadMessageCount} unread`
                    : "Messages"
                }
                className="p-2 text-gray-500 hover:text-gray-700 hover:bg-gray-100 rounded-lg relative inline-flex items-center min-h-[44px]"
              >
                <MessageSquare className="w-5 h-5" aria-hidden="true" />
                {profile.unreadMessageCount > 0 && (
                  <span
                    aria-hidden="true"
                    className="absolute top-1 right-1 min-w-[16px] h-4 px-1 flex items-center justify-center text-[9px] font-bold text-white bg-red-500 rounded-full"
                  >
                    {profile.unreadMessageCount > 99
                      ? "99+"
                      : profile.unreadMessageCount}
                  </span>
                )}
              </Link>
              <NotificationCenter onNotification={refreshBookingView} />
            </div>
          </header>

          {/* Settings shows its own profile visibility controls. */}
          {profile.isProfilePaused &&
            pathname !== "/dashboard/provider/settings" && (
              <DeactivationBanner router={router} />
            )}

          {/* Page content */}
          <main id="provider-content" tabIndex={-1} className={workspace.main}>
            {children}
          </main>
        </div>
      </div>
    </ToastProvider>
  );
}

function ProviderNavigation({
  pathname,
  profile,
  closeMenu,
  closeButton,
}: {
  pathname: string;
  profile: ProviderSidebarProfile;
  closeMenu?: () => void;
  closeButton?: Ref<HTMLButtonElement>;
}) {
  const [isProfileMenuOpen, setIsProfileMenuOpen] = useState(false);
  const accountActionsId = useId();
  const accountMenu = useRef<HTMLDivElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isProfileMenuOpen) return;
    function handleOutsideClick(event: PointerEvent) {
      if (!accountMenu.current?.contains(event.target as Node)) {
        setIsProfileMenuOpen(false);
      }
    }
    document.addEventListener("pointerdown", handleOutsideClick);
    return () =>
      document.removeEventListener("pointerdown", handleOutsideClick);
  }, [isProfileMenuOpen]);

  function followAccountLink() {
    setIsProfileMenuOpen(false);
    closeMenu?.();
  }

  return (
    <>
      <div className="flex h-16 shrink-0 items-center justify-between border-b border-gray-200 px-4">
        <Link
          href="/dashboard/provider"
          onNavigate={closeMenu}
          aria-label="MitaSafi provider dashboard"
          className="inline-flex min-h-[44px] items-center rounded-md"
        >
          <Logo variant="full" color="teal" size="sm" />
        </Link>
        {closeMenu && (
          <button
            type="button"
            ref={closeButton}
            onClick={closeMenu}
            aria-label="Close menu"
            className="grid min-h-[44px] min-w-[44px] place-items-center rounded-lg text-gray-600 hover:bg-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3">
        <nav
          aria-label="Provider navigation"
          className="shrink-0 space-y-1 py-4"
        >
          {navItems.map(({ label, href, icon: Icon, badgeKey }) => {
            const current =
              pathname === href
                ? "page"
                : href !== "/dashboard/provider" &&
                    pathname.startsWith(`${href}/`)
                  ? "location"
                  : undefined;
            const unread = badgeKey ? profile[badgeKey] : 0;

            return (
              <Link
                key={href}
                href={href}
                onNavigate={closeMenu}
                aria-current={current}
                className={cn(
                  "flex items-center justify-between px-3 min-h-[44px] rounded-lg text-sm font-medium transition-colors motion-reduce:transition-none",
                  current
                    ? "bg-brand-50 text-brand-700"
                    : "text-gray-700 hover:bg-gray-100 hover:text-gray-900",
                )}
              >
                <span className="flex items-center gap-3">
                  <Icon
                    aria-hidden="true"
                    className={cn(
                      "h-5 w-5 shrink-0",
                      current ? "text-brand-600" : "text-gray-500",
                    )}
                  />
                  {label}
                </span>
                {unread > 0 && (
                  <>
                    <span className="sr-only">, {unread} unread</span>
                    <span
                      aria-hidden="true"
                      className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1.5 text-[10px] font-bold text-white"
                    >
                      {unread > 99 ? "99+" : unread}
                    </span>
                  </>
                )}
              </Link>
            );
          })}
        </nav>

        <div
          ref={accountMenu}
          className="mt-auto shrink-0 border-t border-gray-200 py-3"
          onKeyDown={(event) => {
            if (event.key === "Escape" && isProfileMenuOpen) {
              event.preventDefault();
              setIsProfileMenuOpen(false);
              accountTrigger.current?.focus({ preventScroll: true });
            }
          }}
        >
          <button
            type="button"
            ref={accountTrigger}
            onClick={() => setIsProfileMenuOpen((open) => !open)}
            aria-expanded={isProfileMenuOpen}
            aria-controls={accountActionsId}
            className="flex min-h-[44px] w-full items-center gap-3 rounded-lg p-2 hover:bg-gray-100"
          >
            <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-100">
              {profile.avatarUrl ? (
                <Image
                  src={profile.avatarUrl}
                  alt=""
                  width={40}
                  height={40}
                  unoptimized
                  className="h-10 w-10 rounded-full object-cover"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="text-sm font-semibold text-brand-700"
                >
                  {profile.name.charAt(0).toUpperCase()}
                </span>
              )}
              {profile.isVerified && (
                <span
                  aria-hidden="true"
                  className="absolute -bottom-0.5 -right-0.5 grid h-5 w-5 place-items-center rounded-full bg-white"
                >
                  <BadgeCheck className="h-4 w-4 text-green-600" />
                </span>
              )}
            </span>
            <span className="min-w-0 flex-1 text-left">
              <span className="block truncate text-sm font-medium text-gray-900">
                {profile.name}
              </span>
              <span className="block truncate text-xs text-gray-600">
                {profile.isVerified ? "Verified provider" : "Service provider"}
              </span>
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "h-4 w-4 shrink-0 text-gray-500 transition-transform motion-reduce:transition-none",
                isProfileMenuOpen && "rotate-180",
              )}
            />
          </button>
          <div
            id={accountActionsId}
            hidden={!isProfileMenuOpen}
            className="mt-1"
          >
            {[
              {
                label: "View Profile",
                href: `/services/provider/${profile.providerId}`,
                icon: Eye,
              },
              {
                label: "Edit Profile",
                href: "/dashboard/provider/profile",
                icon: User,
              },
              {
                label: "Account Settings",
                href: "/dashboard/provider/settings",
                icon: Settings,
              },
            ].map(({ label, href, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                onNavigate={followAccountLink}
                className="flex min-h-[44px] items-center gap-3 rounded-lg px-3 text-sm text-gray-700 hover:bg-gray-100"
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {label}
              </Link>
            ))}
            {/* Sign out posts. As a Link it sat in this list and was
                prefetched, which ended the session as soon as the menu
                rendered. */}
            <form action="/auth/signout" method="post">
              <button
                type="submit"
                className="flex min-h-[44px] w-full items-center gap-3 rounded-lg px-3 text-sm text-red-700 hover:bg-gray-100"
              >
                <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
                Sign out
              </button>
            </form>
          </div>
        </div>
      </div>
    </>
  );
}

// =============================================================================
// DEACTIVATION BANNER SUBCOMPONENT
// =============================================================================

function DeactivationBanner({
  router,
}: {
  router: ReturnType<typeof useRouter>;
}) {
  const { success: showSuccess, error: showError } = useToast();
  const [isReactivating, startReactivation] = useTransition();

  const handleReactivate = useCallback(() => {
    startReactivation(async () => {
      const result = await reactivateProviderAccount();
      if (!result.success) {
        showError("Reactivation failed", result.error || "Please try again");
      } else {
        showSuccess(
          "Profile visible again",
          "Your profile is now visible to clients",
        );
        router.refresh();
      }
    });
  }, [router, showSuccess, showError]);

  return (
    <div className="bg-amber-50 border-b border-amber-200 px-4 lg:px-6 py-3">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0" />
          <div className="min-w-0">
            <p className="text-sm font-medium text-amber-800">
              Your profile is paused
            </p>
            <p className="text-xs text-amber-600 mt-0.5">
              Your profile and services are hidden from clients.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={handleReactivate}
          disabled={isReactivating}
          className="flex-shrink-0 px-4 py-2 text-sm font-medium text-amber-800 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 transition-colors disabled:opacity-50 flex items-center gap-2 min-h-[44px]"
        >
          {isReactivating && <Loader2 className="w-4 h-4 animate-spin" />}
          Resume profile
        </button>
      </div>
    </div>
  );
}
