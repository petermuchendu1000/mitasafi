"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  ChartNoAxesCombined,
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
  MessagesSquare,
  ScrollText,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wallet,
} from "lucide-react";
import { homeFont } from "@/components/landing/home-font";
import { Logo } from "@/components/ui/Logo";
import styles from "./admin-shell.module.css";

interface AdminShellProps {
  children: React.ReactNode;
  adminName: string;
  adminEmail: string;
}

const navItems = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/users", label: "Users", icon: ContactRound, prefetch: false },
  {
    href: "/admin/verifications",
    label: "Verifications",
    icon: ClipboardCheck,
  },
  { href: "/admin/reviews", label: "Reviews", icon: Flag },
  { href: "/admin/providers", label: "Providers", icon: Users },
  { href: "/admin/services", label: "Catalog", icon: FolderTree },
  { href: "/admin/disputes", label: "Disputes", icon: MessagesSquare },
  { href: "/admin/contact-review", label: "Contact review", icon: Inbox, prefetch: false },
  { href: "/admin/payments", label: "Payments", icon: CreditCard },
  { href: "/admin/payouts", label: "Payouts", icon: Wallet },
  {
    href: "/admin/deposit-refund-evidence",
    label: "Deposit refund review",
    short: "Refund review",
    icon: ClipboardList,
    prefetch: false,
  },
  { href: "/admin/audit", label: "Audit log", icon: ScrollText },
  { href: "/admin/analytics", label: "Analytics", icon: ChartNoAxesCombined },
  {
    href: "/admin/announcements",
    label: "Announcements",
    short: "Notices",
    icon: Megaphone,
  },
  {
    href: "/admin/social-posts",
    label: "Social posts",
    icon: Share2,
    prefetch: false,
  },
  { href: "/admin/features", label: "Feature flags", icon: SlidersHorizontal },
  {
    href: "/admin/privacy",
    label: "Privacy requests",
    short: "Privacy",
    icon: ShieldCheck,
  },
];

export function AdminShell({
  children,
  adminName,
  adminEmail,
}: AdminShellProps) {
  const pathname = usePathname();
  const accountName = adminEmail || adminName;

  return (
    <div className={`${homeFont.variable} ${styles.shell}`}>
      <a className={styles.skip} href="#admin-content">
        Skip to content
      </a>
      <header className={styles.sidebar}>
        <div className={styles.masthead}>
          <Link
            className={styles.brand}
            href="/admin"
            aria-label="MitaSafi Admin home"
          >
            <span aria-hidden="true">
              <Logo variant="icon" size="xs" />
            </span>
            <span>MitaSafi Admin</span>
          </Link>
          <div className={styles.account}>
            <span className={styles.identity} title={accountName}>
              {accountName}
            </span>
            <a className={styles.signOut} href="/auth/signout">
              <LogOut size={16} aria-hidden="true" /> Sign out
            </a>
          </div>
        </div>

        <nav className={styles.navigation} aria-label="Admin">
          {navItems.map(({ href, label, short, icon: Icon, prefetch }) => {
            const exact = pathname === href;
            const nested = href !== "/admin" && pathname.startsWith(`${href}/`);
            return (
              <Link
                key={href}
                href={href}
                prefetch={prefetch}
                aria-current={exact ? "page" : nested ? "location" : undefined}
              >
                <Icon size={17} aria-hidden="true" />
                {short ? (
                  <>
                    <span className={styles.fullLabel}>{label}</span>
                    <span className={styles.shortLabel}>{short}</span>
                  </>
                ) : (
                  label
                )}
              </Link>
            );
          })}
        </nav>
      </header>

      <main id="admin-content" className={styles.main} tabIndex={-1}>
        <div className={styles.content}>{children}</div>
      </main>
    </div>
  );
}
