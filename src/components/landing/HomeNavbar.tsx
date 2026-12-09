"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { Logo } from "@/components/ui/Logo";
import { NotificationCenter } from "@/components/shared/NotificationCenter";
import {
  subscribeSavedListings,
  readSavedListings,
  getSavedListingsServerSnapshot,
} from "@/lib/saved-listings/store";
import { useSignedIn } from "@/hooks/useSignedIn";
import { HomeIcon } from "./HomeIcons";
import styles from "./HomePage.module.css";

const navLinks = [
  { label: "Rentals", href: "/properties" },
  { label: "Home services", href: "/services" },
  { label: "For landlords", href: "/landlords" },
  { label: "For providers", href: "/service-providers" },
];

function SavedLink() {
  const saved = useSyncExternalStore(
    subscribeSavedListings,
    readSavedListings,
    getSavedListingsServerSnapshot,
  );
  const count = saved.length;
  const label =
    count === 0
      ? "Saved homes"
      : count + " saved " + (count === 1 ? "home" : "homes");

  return (
    <Link
      href="/saved"
      className={styles.iconButton}
      aria-label={label}
      title={label}
    >
      <HomeIcon name="heart" size={22} />
      {count > 0 && (
        <span className={styles.savedBadge} aria-hidden="true">
          {count > 99 ? "99+" : count}
        </span>
      )}
    </Link>
  );
}

/**
 * `showBookings` means "this is a bookings page", which is a fact about the
 * route, not about the person. It used to be the only thing standing between a
 * signed-in tenant and a "Log in" button on every public page. It now does the
 * one job it can honestly do: it says this route cannot be reached signed out,
 * which lets the account link render on the first frame instead of after the
 * session resolves, and it chooses /dashboard/bookings as the destination
 * because that is where someone on a bookings page wants to go back to.
 */
export function HomeNavbar({
  activePage,
  showBookings,
}: { activePage?: "rentals" | "services"; showBookings?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const activeHref =
    activePage === "rentals"
      ? "/properties"
      : activePage === "services"
        ? "/services"
        : undefined;
  const signedIn = useSignedIn(showBookings ? true : undefined);
  // /dashboard sends providers and landlords to their own dashboards, so one
  // link is right for every role.
  const accountHref = showBookings ? "/dashboard/bookings" : "/dashboard";
  const accountLabel = showBookings ? "My bookings" : "Dashboard";

  useEffect(() => {
    if (!open) return;

    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    }
    document.addEventListener("keydown", dismiss);
    return () => document.removeEventListener("keydown", dismiss);
  }, [open]);

  return (
    <header className={styles.header}>
      <div className={styles.wrap}>
        <nav className={styles.nav} aria-label="Main navigation">
          <Link
            href="/"
            aria-label="MitaSafi home"
            className={styles.brand}
            onClick={() => setOpen(false)}
          >
            <Logo variant="full" color="teal" size="sm" />
          </Link>
          <div className={styles.desktopNav}>
            {navLinks.map(({ label, href }) => (
              <Link
                key={href}
                href={href}
                aria-current={href === activeHref ? "page" : undefined}
              >
                {label}
              </Link>
            ))}
          </div>
          <div className={styles.navActions}>
            <div className={styles.notifications}>
              <NotificationCenter
                triggerIcon={<HomeIcon name="bell" size={22} />}
              />
            </div>
            <SavedLink />
            {/* null is "not known yet" and renders nothing, because either
                guess is a wrong answer printed on the page. It resolves on the
                first client tick. */}
            {signedIn === true && (
              <Link href={accountHref} className={styles.signUp}>
                {accountLabel}
              </Link>
            )}
            {signedIn === false && (
              <>
                <Link href="/login" className={styles.login}>
                  Log in
                </Link>
                <Link href="/signup" className={styles.signUp}>
                  Sign up
                </Link>
              </>
            )}
            <button
              ref={button}
              type="button"
              className={styles.menuButton}
              aria-label={open ? "Close menu" : "Open menu"}
              aria-controls="mitasafi-home-menu"
              aria-expanded={open}
              onClick={() => setOpen((value) => !value)}
            >
              <HomeIcon name={open ? "close" : "menu"} size={23} />
            </button>
          </div>
          <div
            className={styles.mobileMenu}
            hidden={!open}
            id="mitasafi-home-menu"
          >
            {navLinks.map(({ label, href }) => (
              <Link
                key={href}
                href={href}
                aria-current={href === activeHref ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                {label}
              </Link>
            ))}
            {/*
              The wrapper is what separates the account row from the navigation
              rows: HomePage.module.css:55 gives `.mobileMenu > div` the top
              border and the gap, and :56 makes its last link the filled button.
              Without it the account link reads as a sixth place to navigate to
              rather than the thing to do.
            */}
            {signedIn === true && (
              <div>
                <Link href={accountHref} onClick={() => setOpen(false)}>
                  {accountLabel}
                </Link>
              </div>
            )}
            {signedIn === false && (
              <div>
                <Link href="/login" onClick={() => setOpen(false)}>
                  Log in
                </Link>
                <Link href="/signup" onClick={() => setOpen(false)}>
                  Sign up
                </Link>
              </div>
            )}
          </div>
        </nav>
      </div>
    </header>
  );
}
