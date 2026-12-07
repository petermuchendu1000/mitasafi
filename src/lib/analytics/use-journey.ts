"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { createJourneyTracker } from "./journey-browser";

export function JourneyTracker() {
  const pathname = usePathname();
  const tracker = useRef<ReturnType<typeof createJourneyTracker> | null>(null);

  useEffect(() => {
    tracker.current ??= createJourneyTracker();
    return tracker.current.listen();
  }, []);

  useEffect(() => {
    if (pathname) tracker.current?.open(pathname);
  }, [pathname]);

  return null;
}
