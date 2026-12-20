"use client";

import {
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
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
import { homeFont } from "./home-font";
import styles from "./HomePage.module.css";

const marketplace = [
  { label: "Rentals", href: "/properties" },
  { label: "Find My Home", href: "/find-my-home" },
  { label: "Home services", href: "/services" },
];

const marketplacePartners = [
  { label: "For landlords", href: "/landlords" },
  { label: "For providers", href: "/service-providers" },
];

const moreLinks = [
  ...marketplacePartners,
  { label: "Help centre", href: "/help" },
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
}: { activePage?: "rentals" | "find-my-home" | "services"; showBookings?: boolean } = {}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const openWithKeyboard = useRef(false);
  const activeHref =
    activePage === "rentals"
      ? "/properties"
      : activePage === "find-my-home"
        ? "/find-my-home"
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
    const desktop = window.matchMedia?.("(min-width: 1050px)");
    if (openWithKeyboard.current) menu.current?.querySelector("a")?.focus();
    function closeOnOutsidePointer(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !header.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    }
    function closeOnDesktop(event: MediaQueryListEvent) {
      if (event.matches) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOnOutsidePointer);
    desktop?.addEventListener?.("change", closeOnDesktop);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      desktop?.removeEventListener?.("change", closeOnDesktop);
    };
  }, [open]);

  function onMenuKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || !open) return;
    event.preventDefault();
    event.stopPropagation();
    button.current?.focus();
    setOpen(false);
  }

  return (
    <header
      className={`${homeFont.variable} ${styles.header}`}
      ref={header}
      onKeyDown={onMenuKeyDown}
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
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
            {[...marketplace, ...marketplacePartners].map(({ label, href }) => (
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
              onClick={(event) => {
                openWithKeyboard.current = !open && event.detail === 0;
                setOpen(!open);
              }}
            >
              <HomeIcon name={open ? "close" : "menu"} size={20} />
              <span>Menu</span>
            </button>
          </div>
          <div className={styles.mobileMarketplace}>
            {marketplace.map(({ label, href }) => (
              <Link
                key={href}
                href={href}
                aria-current={href === activeHref ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                {label}
              </Link>
            ))}
          </div>
          <div
            className={styles.mobileMenu}
            hidden={!open}
            id="mitasafi-home-menu"
            ref={menu}
          >
            {moreLinks.map(({ label, href }) => (
              <Link
                key={href}
                href={href}
                aria-current={href === activeHref ? "page" : undefined}
                onClick={() => setOpen(false)}
              >
                {label}
              </Link>
            ))}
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
