"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import {
  ChartNoAxesCombined,
  ChevronRight,
  ClipboardCheck,
  ClipboardList,
  ContactRound,
  CreditCard,
  FolderTree,
  Flag,
  Inbox,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  MessagesSquare,
  ScrollText,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
  type LucideIcon,
} from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { Logo } from "@/components/ui/Logo";
import styles from "./admin-shell.module.css";

interface AdminShellProps {
  children: ReactNode;
  adminName: string;
  adminEmail: string;
}

type Destination = {
  href: string;
  label: string;
  icon: LucideIcon;
  prefetch?: false;
};

const destinations: { label?: string; links: Destination[] }[] = [
  { links: [{ href: "/admin", label: "Dashboard", icon: LayoutDashboard }] },
  {
    label: "People & marketplace",
    links: [
      {
        href: "/admin/users",
        label: "Users",
        icon: ContactRound,
        prefetch: false,
      },
      { href: "/admin/providers", label: "Providers", icon: Users },
      {
        href: "/admin/verifications",
        label: "Verifications",
        icon: ClipboardCheck,
      },
      { href: "/admin/services", label: "Catalog", icon: FolderTree },
      { href: "/admin/reviews", label: "Reviews", icon: Flag },
    ],
  },
  {
    label: "Support & trust",
    links: [
      { href: "/admin/disputes", label: "Disputes", icon: MessagesSquare },
      {
        href: "/admin/contact-review",
        label: "Contact review",
        icon: Inbox,
        prefetch: false,
      },
      { href: "/admin/privacy", label: "Privacy requests", icon: ShieldCheck },
    ],
  },
  {
    label: "Finance",
    links: [
      { href: "/admin/payments", label: "Payments", icon: CreditCard },
      { href: "/admin/payouts", label: "Payouts", icon: Wallet },
      {
        href: "/admin/deposit-refund-evidence",
        label: "Deposit refund review",
        icon: ClipboardList,
        prefetch: false,
      },
    ],
  },
  {
    label: "Growth & insights",
    links: [
      {
        href: "/admin/analytics",
        label: "Analytics",
        icon: ChartNoAxesCombined,
      },
      { href: "/admin/announcements", label: "Announcements", icon: Megaphone },
      {
        href: "/admin/social-posts",
        label: "Social posts",
        icon: Share2,
        prefetch: false,
      },
    ],
  },
  {
    label: "System",
    links: [
      { href: "/admin/audit", label: "Audit log", icon: ScrollText },
      {
        href: "/admin/features",
        label: "Feature flags",
        icon: SlidersHorizontal,
      },
    ],
  },
];

const allDestinations = destinations.flatMap(({ links }) => links);
const mobileNavigationId = "admin-mobile-navigation";

function currentDestination(pathname: string, href: string) {
  if (pathname === href) return "page" as const;
  if (href !== "/admin" && pathname.startsWith(`${href}/`))
    return "location" as const;
  return undefined;
}

function AdminBrand() {
  return (
    <Link
      className={styles.brand}
      href="/admin"
      aria-label="MitaSafi Admin home"
    >
      <span className={styles.brandMark} aria-hidden="true">
        <Logo variant="icon" size="xs" />
      </span>
      <span className={styles.brandName}>
        MitaSafi <span>Admin</span>
      </span>
    </Link>
  );
}

function AdminNavigation({
  pathname,
  onNavigate,
}: {
  pathname: string;
  onNavigate?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <nav className={styles.navigation} aria-label="Admin">
      {destinations.map(({ label, links }) => (
        <div className={styles.navGroup} key={label ?? "/admin"}>
          {label && <p className={styles.groupTitle}>{label}</p>}
          <ul className={styles.navLinks} role="list">
            {links.map(({ href, label, icon: Icon, prefetch }) => (
              <li key={href}>
                <Link
                  className={styles.navLink}
                  href={href}
                  prefetch={prefetch}
                  aria-current={currentDestination(pathname, href)}
                  onClick={onNavigate}
                >
                  <Icon size={17} aria-hidden="true" />
                  {label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function AdminAccount({ name, email }: { name: string; email: string }) {
  const displayedName = name || email || "Admin";
  const initials = Array.from(displayedName.trim())[0]?.toUpperCase() || "A";

  return (
    <div className={styles.account}>
      <div className={styles.identity}>
        <span className={styles.avatar} aria-hidden="true">
          {initials}
        </span>
        <div className={styles.identityText}>
          <p className={styles.accountName} title={displayedName}>
            {displayedName}
          </p>
          {email && email !== displayedName && (
            <p className={styles.accountEmail} title={email}>
              {email}
            </p>
          )}
        </div>
      </div>
      {/* Posts. A GET here is fired by prefetchers and link scanners, which
          would sign the admin out without a click. */}
      <form action="/auth/signout" method="post">
        <button type="submit" className={styles.signOut}>
          <LogOut size={16} aria-hidden="true" /> Sign out
        </button>
      </form>
    </div>
  );
}

export function AdminShell({
  children,
  adminName,
  adminEmail,
}: AdminShellProps) {
  const pathname = usePathname()?.replace(/\/$/, "") ?? "";
  const section = allDestinations.find(({ href }) =>
    currentDestination(pathname, href),
  );
  const drawer = useRef<HTMLDialogElement>(null);
  const openButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const main = useRef<HTMLElement>(null);
  const restoreToContent = useRef(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    if (drawer.current?.open) {
      restoreToContent.current = true;
      drawer.current.close();
    }
  }, [pathname]);

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 900px)");
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches && drawer.current?.open) {
        restoreToContent.current = true;
        drawer.current.close();
      }
    }

    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, []);

  function openMenu() {
    if (!drawer.current || drawer.current.open) return;
    drawer.current.showModal();
    setMenuOpen(true);
    closeButton.current?.focus();
  }

  function closeMenu(toContent = false) {
    if (!drawer.current?.open) return;
    restoreToContent.current = toContent;
    drawer.current.close();
  }

  function onMenuClose() {
    setMenuOpen(false);
    const target = restoreToContent.current ? main.current : openButton.current;
    restoreToContent.current = false;
    target?.focus({ preventScroll: true });
  }

  function followDestination(event: MouseEvent<HTMLAnchorElement>) {
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
      closeMenu(true);
  }

  return (
    <div className={`${homeFont.variable} ${styles.shell}`}>
      <a className={styles.skip} href="#admin-content">
        Skip to content
      </a>
      <aside className={styles.sidebar}>
        <div className={styles.sidebarBrand}>
          <AdminBrand />
        </div>
        <AdminNavigation pathname={pathname} />
      </aside>

      <div className={styles.workspace}>
        <header className={styles.utility}>
          <div className={styles.utilityInner}>
            <div className={styles.mobileBrand}>
              <button
                className={styles.iconButton}
                type="button"
                ref={openButton}
                aria-label="Open admin navigation"
                aria-haspopup="dialog"
                aria-controls={mobileNavigationId}
                aria-expanded={menuOpen}
                onClick={openMenu}
              >
                <Menu size={21} aria-hidden="true" />
              </button>
              <AdminBrand />
            </div>
            <nav className={styles.breadcrumb} aria-label="Breadcrumb">
              {pathname === "/admin" ? (
                <span aria-current="page">Dashboard</span>
              ) : (
                <>
                  <Link href="/admin">Admin</Link>
                  {section && (
                    <>
                      <ChevronRight size={14} aria-hidden="true" />
                      <span aria-current="location">{section.label}</span>
                    </>
                  )}
                </>
              )}
            </nav>
            <div className={styles.desktopAccount}>
              <AdminAccount name={adminName} email={adminEmail} />
            </div>
          </div>
        </header>

        <main
          id="admin-content"
          className={styles.main}
          tabIndex={-1}
          ref={main}
        >
          <div className={styles.content}>{children}</div>
        </main>
      </div>

      <dialog
        className={styles.drawer}
        id={mobileNavigationId}
        ref={drawer}
        aria-labelledby={`${mobileNavigationId}-title`}
        onClose={onMenuClose}
        onCancel={(event) => {
          event.preventDefault();
          closeMenu();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) closeMenu();
        }}
      >
        <div className={styles.drawerPanel}>
          <div className={styles.drawerHeader}>
            <h2 id={`${mobileNavigationId}-title`}>Admin navigation</h2>
            <button
              className={styles.iconButton}
              type="button"
              aria-label="Close admin navigation"
              ref={closeButton}
              onClick={() => closeMenu()}
            >
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <AdminNavigation pathname={pathname} onNavigate={followDestination} />
          <div className={styles.drawerAccount}>
            <AdminAccount name={adminName} email={adminEmail} />
          </div>
        </div>
      </dialog>
    </div>
  );
}
