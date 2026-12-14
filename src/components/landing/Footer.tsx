import type { ReactNode } from "react";
import Link from "next/link";
import { Facebook, Instagram, Linkedin, Mail, Twitter } from "lucide-react";
import { Logo } from "@/components/ui/Logo";
import { CONTACT_EMAIL } from "@/lib/site/urls";
import { homeFont } from "./home-font";
import styles from "./HomePage.module.css";

const groups = [
  {
    label: "Find what you need",
    links: [
      { label: "Browse rentals", href: "/properties" },
      { label: "Home services", href: "/services" },
      { label: "Saved homes", href: "/saved" },
      { label: "Search by location", href: "/find" },
    ],
  },
  {
    label: "Work with MitaSafi",
    links: [
      { label: "For landlords", href: "/landlords" },
      { label: "For service providers", href: "/service-providers" },
      { label: "Listing tips", href: "/help/listing-tips" },
    ],
  },
  {
    label: "Help and advice",
    links: [
      { label: "Help centre", href: "/help" },
      { label: "Tenant guide", href: "/guides/tenants" },
      { label: "Safety tips", href: "/safety" },
      { label: "Tenant rights", href: "/tenant-rights" },
      { label: "Contact", href: "/contact" },
    ],
  },
];

const socialLinks = [
  { icon: Facebook, href: "https://facebook.com/mitasafi", label: "Facebook" },
  { icon: Twitter, href: "https://twitter.com/mitasafi", label: "X (Twitter)" },
  {
    icon: Instagram,
    href: "https://instagram.com/mitasafi",
    label: "Instagram",
  },
  {
    icon: Linkedin,
    href: "https://linkedin.com/company/mitasafi",
    label: "LinkedIn",
  },
];

export function Footer({ children }: { children?: ReactNode }) {
  return (
    <footer className={`${homeFont.variable} ${styles.footer}`}>
      <div className={styles.wrap}>
        <div className={styles.footerGrid}>
          <div className={styles.footerBrand}>
            <Link href="/" aria-label="MitaSafi home">
              <Logo variant="full" color="white" size="sm" />
            </Link>
            <p>Rental homes and home services across Kenya.</p>
            <a href={`mailto:${CONTACT_EMAIL}`}>
              <Mail size={18} aria-hidden="true" />
              {CONTACT_EMAIL}
            </a>
            <div
              className={styles.footerSocial}
              aria-label="Follow MitaSafi"
              role="group"
            >
              {socialLinks.map(({ label, href, icon: Icon }) => (
                <a
                  key={href}
                  href={href}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={label}
                >
                  <Icon size={18} aria-hidden="true" />
                </a>
              ))}
            </div>
          </div>
          {groups.map(({ label, links }) => (
            <nav key={label} aria-label={label}>
              <h2>{label}</h2>
              <ul>
                {links.map(({ href, label }) => (
                  <li key={href}>
                    <Link href={href}>{label}</Link>
                  </li>
                ))}
                {children && label === "Help and advice" && (
                  <li>
                    <Link href="/#faq">Frequently asked questions</Link>
                  </li>
                )}
              </ul>
            </nav>
          ))}
        </div>
        {children}
        <div className={styles.footerBottom}>
          <span>© {new Date().getFullYear()} MitaSafi</span>
          <nav aria-label="Legal and privacy">
            <Link href="/privacy">Privacy</Link>
            <Link href="/terms">Terms</Link>
            <Link href="/privacy#cookies">Cookies</Link>
            <Link href="/privacy#measurement">Analytics preference</Link>
          </nav>
        </div>
      </div>
    </footer>
  );
}
