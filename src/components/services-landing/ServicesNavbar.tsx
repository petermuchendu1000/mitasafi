"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { Menu, X } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { buttonVariants } from "@/components/ui/Button";
import { useSignedIn } from "@/hooks/useSignedIn";

const navigation = [
  { label: "Browse services", href: "/services/browse" },
  {
    label: "Available providers",
    href: "/services/browse?available=true&sort=response_time",
  },
  { label: "For providers", href: "/service-providers" },
  { label: "Pricing", href: "#pricing" },
];

const navLink =
  "inline-flex min-h-11 items-center rounded-md px-2.5 text-sm font-semibold text-[var(--muted)] hover:bg-brand-50 hover:text-brand-800";

export function ServicesNavbar() {
  const signedIn = useSignedIn();
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  const panelId = useId();

  useEffect(() => {
    if (!open) return;
    function dismiss(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    }
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !header.current?.contains(event.target)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener("keydown", dismiss);
    document.addEventListener("pointerdown", outside);
    return () => {
      document.removeEventListener("keydown", dismiss);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);

  const close = () => setOpen(false);
  const accountLinks =
    signedIn === null ? null : (
      <>
        {!signedIn && (
          <Link href="/login" className={navLink} onClick={close}>
            Log in
          </Link>
        )}
        <Link
          href={signedIn ? "/dashboard" : "/signup"}
          className={buttonVariants({ size: "md" })}
          onClick={close}
        >
          {signedIn ? "Dashboard" : "Create account"}
        </Link>
      </>
    );

  return (
    <header
      ref={header}
      className="fixed inset-x-0 top-0 z-50 border-b border-[var(--line)] bg-white"
      onBlur={(event) => {
        if (
          open &&
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          close();
      }}
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-2 focus:z-[60] focus:rounded-md focus:bg-white focus:p-3 focus:text-brand-800"
      >
        Skip to content
      </a>
      <nav
        aria-label="Services navigation"
        className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8"
      >
        <div className="flex h-16 items-center justify-between gap-2 lg:h-20">
          <Link
            href="/"
            className="inline-flex min-h-11 shrink-0 items-center rounded-md"
            aria-label="MitaSafi home"
          >
            <Logo variant="full" color="teal" size="sm" />
          </Link>
          <div className="hidden items-center gap-1 lg:flex">
            {navigation.map(({ href, label }) => (
              <Link key={href} href={href} className={navLink}>
                {label}
              </Link>
            ))}
          </div>
          <div className="hidden items-center gap-2 lg:flex">
            {accountLinks}
          </div>
          <div className="flex items-center gap-1 lg:hidden">
            <Link
              href="/services/browse"
              className={navLink + " px-1.5"}
              aria-label="Browse services"
            >
              Browse
            </Link>
            <button
              ref={button}
              type="button"
              className="inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-semibold text-brand-800 hover:bg-brand-50"
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((current) => !current)}
            >
              {open ? (
                <X size={18} aria-hidden="true" />
              ) : (
                <Menu size={18} aria-hidden="true" />
              )}
              Menu
            </button>
          </div>
        </div>
        <div
          id={panelId}
          hidden={!open}
          className="max-h-[calc(100dvh-4rem)] overflow-y-auto lg:hidden"
        >
          <div className="grid gap-1 border-t border-[var(--line)] py-3">
            {navigation.map(({ href, label }) => (
              <Link key={href} href={href} className={navLink} onClick={close}>
                {label}
              </Link>
            ))}
            {signedIn !== null && (
              <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-[var(--line)] pt-3">
                {accountLinks}
              </div>
            )}
          </div>
        </div>
      </nav>
    </header>
  );
}
