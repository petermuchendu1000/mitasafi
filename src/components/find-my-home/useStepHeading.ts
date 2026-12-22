"use client";

import { useEffect, useRef } from "react";

/** Keep the progress and new heading in view after Back, Continue or Start over. */
export function useStepHeading(step: number) {
  const containerRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousStep = useRef(step);

  useEffect(() => {
    if (previousStep.current === step) return;
    previousStep.current = step;
    const container = containerRef.current;
    const heading = headingRef.current;
    if (!container || !heading) return;

    heading.focus({ preventScroll: true });
    const header = document.querySelector<HTMLElement>("header");
    const headerOffset = header?.getBoundingClientRect().height ?? 0;
    const top =
      container.getBoundingClientRect().top +
      window.scrollY -
      headerOffset -
      16;
    window.scrollTo({ top: Math.max(0, top), behavior: "auto" });
  }, [step]);

  return { containerRef, headingRef };
}
