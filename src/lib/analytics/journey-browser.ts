import {
  journeyActiveMaxSeconds,
  journeyBuckets,
  journeyEnabledValue,
  journeyOptedIn,
  journeyPreferenceChangedEvent,
  journeyPreferenceHeader,
  marketplaceJourneyEndpoint,
  type JourneyObservation,
  type JourneySurface,
} from "./journey";
import { analyticsOptedOut, marketplaceSurface } from "./signals";
import { sendMeasurement } from "./use-analytics";

type Experience = (typeof journeyBuckets.page)[number];
type Entry = (typeof journeyBuckets.entry)[number];
type Outbound = (typeof journeyBuckets.outbound)[number];
const idleLimit = 30_000;
const flushInterval = 15_000;

const searchHosts = [
  "bing.com",
  "duckduckgo.com",
  "search.yahoo.com",
  "search.brave.com",
  "ecosia.org",
  "startpage.com",
];
const socialHosts = [
  "facebook.com",
  "fb.com",
  "fb.me",
  "instagram.com",
  "tiktok.com",
  "twitter.com",
  "x.com",
  "t.co",
  "linkedin.com",
  "pinterest.com",
  "reddit.com",
  "youtube.com",
  "youtu.be",
  "whatsapp.com",
  "wa.me",
  "t.me",
  "threads.com",
  "threads.net",
  "snapchat.com",
];

function hostIn(host: string, domains: readonly string[]) {
  return domains.some(
    (domain) => host === domain || host.endsWith(`.${domain}`),
  );
}

function googleHost(host: string) {
  return /(?:^|\.)google\.(?:com|com\.[a-z]{2}|co\.[a-z]{2}|[a-z]{2})$/.test(
    host,
  );
}

export function journeySurface(pathname: string): JourneySurface | null {
  const path =
    pathname.length > 1 && pathname.endsWith("/")
      ? pathname.slice(0, -1)
      : pathname;
  const standard = marketplaceSurface(path);
  if (standard) return standard;
  if (path === "/find" || /^\/find\/[^/]+\/[^/]+$/.test(path))
    return "local_search";
  if (path === "/landlords") return "landlords";
  if (path === "/guides/tenants") return "tenant_guide";
  if (path === "/login") return "sign_in";
  if (path === "/signup") return "sign_up";
  return null;
}

function entryChannel(search: string, host: string | undefined): Entry {
  const medium =
    search.length <= 8192
      ? new URLSearchParams(search).get("utm_medium")?.trim().toLowerCase()
      : null;
  if (medium === "paid_search" || medium === "paid-search")
    return "paid_search";
  if (medium === "paid_social" || medium === "paid-social")
    return "paid_social";
  if (medium === "email") return "email";
  if (medium === "organic" || medium === "organic_search") return "search";
  if (medium === "social" || medium === "organic_social") return "social";
  if (medium === "cpc" || medium === "ppc")
    return host && hostIn(host, socialHosts) ? "paid_social" : "paid_search";
  if (!host) return "direct";
  if (googleHost(host) || hostIn(host, searchHosts)) return "search";
  if (hostIn(host, socialHosts)) return "social";
  return "referral";
}

function documentReferrer() {
  const referrer = document.referrer;
  if (!referrer || referrer.length > 4096) return null;
  try {
    const url = new URL(referrer);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

function outboundType(anchor: HTMLAnchorElement): Outbound | null {
  if (anchor.protocol === "tel:") return "call";
  if (anchor.protocol === "mailto:") return "email";
  if (
    (anchor.protocol !== "http:" && anchor.protocol !== "https:") ||
    anchor.origin === location.origin
  )
    return null;

  if (
    hostIn(anchor.hostname, [
      "maps.app.goo.gl",
      "maps.apple.com",
      "openstreetmap.org",
    ]) ||
    (googleHost(anchor.hostname) &&
      (anchor.hostname.startsWith("maps.") ||
        /^\/maps(?:\/|$)/.test(anchor.pathname)))
  )
    return "maps";
  if (hostIn(anchor.hostname, socialHosts)) return "social";
  return "other";
}

export function journeyMeasurementAllowed() {
  try {
    const browser = navigator as Navigator & { globalPrivacyControl?: boolean };
    const cookie = document.cookie;
    return (
      !browser.globalPrivacyControl &&
      browser.doNotTrack !== "1" &&
      !analyticsOptedOut(cookie) &&
      journeyOptedIn(cookie)
    );
  } catch {
    return false;
  }
}

function measure(observation: JourneyObservation) {
  if (!journeyMeasurementAllowed()) return;
  sendMeasurement(marketplaceJourneyEndpoint, observation, {
    [journeyPreferenceHeader]: journeyEnabledValue,
  });
}

function hasFocus() {
  // Some mobile WebViews report no document focus even when the page is
  // visible. The visibility and blur listeners still stop their timers.
  return (
    document.hasFocus() ||
    window.matchMedia?.("(pointer: coarse)").matches === true
  );
}

export function trackJourneyOutbound(bucket: Outbound) {
  const surface = journeySurface(window.location.pathname);
  if (surface && document.visibilityState === "visible" && hasFocus()) {
    measure({ surface, kind: "outbound", bucket, value: 1 });
  }
}

function experience(): Experience {
  const browser = navigator as Navigator & { standalone?: boolean };
  return browser.standalone ||
    window.matchMedia?.("(display-mode: standalone)").matches
    ? "installed_web"
    : "browser";
}

type Visit = {
  surface: JourneySurface;
  experience: Experience;
  start: number | null;
  expires: number;
  elapsed: number;
  depth: number;
};

// Everything here is local to one document. The API receives fixed categories
// and bounded totals rather than the path, source URL, or an event sequence ID.
export function createJourneyTracker() {
  let path: string | null = null;
  let initialized = false;
  let focused = hasFocus();
  let suspended = false;
  let visit: Visit | null = null;

  function foreground() {
    return !suspended && focused && document.visibilityState === "visible";
  }

  function permittedVisit() {
    if (visit && !journeyMeasurementAllowed()) visit = null;
    return visit;
  }

  function advance(current: Visit, now: number) {
    if (current.start === null) return;
    current.elapsed += Math.max(
      0,
      Math.min(now, current.expires) - current.start,
    );
    current.start = now < current.expires ? now : null;
  }

  function submitTime(current: Visit) {
    const value = Math.min(
      Math.floor(current.elapsed / 1000),
      journeyActiveMaxSeconds,
    );
    if (value < 1) return;
    current.elapsed -= value * 1000;
    measure({
      surface: current.surface,
      kind: "active",
      bucket: current.experience,
      value,
    });
  }

  function pause() {
    const current = permittedVisit();
    if (!current) return;
    advance(current, performance.now());
    current.start = null;
    submitTime(current);
  }

  function pulse() {
    const current = permittedVisit();
    if (!current || !foreground()) return;
    const now = performance.now();
    advance(current, now);
    if (current.elapsed >= journeyActiveMaxSeconds * 1000) submitTime(current);
    current.start = now;
    current.expires = now + idleLimit;
  }

  function startVisit(surface: JourneySurface) {
    visit = {
      surface,
      experience: experience(),
      start: null,
      expires: 0,
      elapsed: 0,
      depth: 0,
    };
    measure({ surface, kind: "page", bucket: visit.experience, value: 1 });
    pulse();
  }

  function open(pathname: string) {
    const first = !initialized;
    initialized = true;
    const surface = journeySurface(pathname);
    const nextPath = surface ? pathname : null;
    if (nextPath === path) return;
    const previous = permittedVisit()?.surface;
    pause();
    path = nextPath;
    visit = null;
    if (!surface || !journeyMeasurementAllowed()) return;

    startVisit(surface);
    if (previous) {
      measure({ surface, kind: "transition", bucket: previous, value: 1 });
    } else if (first) {
      const referrer = documentReferrer();
      if (referrer?.origin === location.origin) {
        const from = journeySurface(referrer.pathname);
        if (from && referrer.pathname !== pathname)
          measure({ surface, kind: "transition", bucket: from, value: 1 });
      } else {
        measure({
          surface,
          kind: "entry",
          bucket: entryChannel(location.search, referrer?.hostname),
          value: 1,
        });
      }
    }
  }

  function onPreferenceChanged() {
    const current = permittedVisit();
    if (current || !path || !journeyMeasurementAllowed()) return;
    const surface = journeySurface(path);
    if (surface) startVisit(surface);
  }

  function onFocus() {
    focused = true;
    onPreferenceChanged();
    pulse();
  }

  function onBlur() {
    pause();
    focused = false;
  }

  function onVisibility() {
    if (document.visibilityState !== "visible") {
      pause();
      return;
    }
    focused = hasFocus();
    onPreferenceChanged();
    pulse();
  }

  function onPageHide() {
    pause();
    suspended = true;
  }

  function onPageShow() {
    suspended = false;
    onVisibility();
  }

  function onScroll() {
    const current = permittedVisit();
    if (!current || !foreground()) return;
    pulse();
    if (current.depth >= 90) return;
    const root = document.scrollingElement ?? document.documentElement;
    if (root.scrollTop <= 0 || root.scrollHeight <= root.clientHeight) return;
    const depth =
      ((root.scrollTop + root.clientHeight) / root.scrollHeight) * 100;
    for (const bucket of journeyBuckets.scroll) {
      const threshold = Number(bucket);
      if (threshold <= current.depth || threshold > depth) continue;
      measure({ surface: current.surface, kind: "scroll", bucket, value: 1 });
      current.depth = threshold;
    }
  }

  function onClick(event: MouseEvent) {
    const current = permittedVisit();
    if (
      !current ||
      !foreground() ||
      event.defaultPrevented ||
      !(event.target instanceof Element)
    )
      return;
    if (event.button !== (event.type === "auxclick" ? 1 : 0)) return;
    const target = event.target.closest(
      "a[href], button, input, select, textarea, summary",
    );
    if (!(target instanceof HTMLAnchorElement)) return;
    const bucket = outboundType(target);
    if (bucket)
      measure({ surface: current.surface, kind: "outbound", bucket, value: 1 });
  }

  function listen() {
    const events = new AbortController();
    const options = { passive: true, signal: events.signal };
    window.addEventListener("focus", onFocus, options);
    window.addEventListener("blur", onBlur, options);
    window.addEventListener("pagehide", onPageHide, options);
    window.addEventListener("pageshow", onPageShow, options);
    window.addEventListener(
      journeyPreferenceChangedEvent,
      onPreferenceChanged,
      options,
    );
    document.addEventListener("visibilitychange", onVisibility, options);
    document.addEventListener("pointerdown", pulse, options);
    document.addEventListener("keydown", pulse, options);
    document.addEventListener("scroll", onScroll, options);
    document.addEventListener("click", onClick, options);
    document.addEventListener("auxclick", onClick, options);
    const id = window.setInterval(() => {
      const current = permittedVisit();
      if (!current) return;
      if (!foreground()) {
        current.start = null;
        return;
      }
      advance(current, performance.now());
      submitTime(current);
    }, flushInterval);
    return () => {
      events.abort();
      window.clearInterval(id);
    };
  }

  return { open, listen };
}
