"use client";

import { useEffect, useRef, type ComponentPropsWithoutRef } from "react";
import {
  providerTouchEndpoint,
  type ProviderTouchMetric,
} from "./provider-touch";
import { sendMeasurement } from "./use-analytics";

type ContactMetric = Extract<
  ProviderTouchMetric,
  "call_intent" | "whatsapp_intent"
>;
type ViewMetric = Exclude<ProviderTouchMetric, ContactMetric>;

export function ProviderTouchView({
  providerId,
  metric,
}: {
  providerId: string;
  metric: ViewMetric;
}) {
  const last = useRef<string | null>(null);
  useEffect(() => {
    const view = `${providerId}/${metric}`;
    if (last.current === view) return;
    last.current = view;
    sendMeasurement(providerTouchEndpoint, { providerId, metric });
  }, [providerId, metric]);
  return null;
}

export function ProviderContactLink({
  providerId,
  metric,
  onClick,
  onAuxClick,
  ...props
}: ComponentPropsWithoutRef<"a"> & {
  providerId: string | null;
  metric: ContactMetric;
}) {
  return (
    <a
      {...props}
      onClick={(event) => {
        onClick?.(event);
        if (providerId && !event.defaultPrevented && event.button === 0) {
          sendMeasurement(providerTouchEndpoint, { providerId, metric });
        }
      }}
      onAuxClick={(event) => {
        onAuxClick?.(event);
        if (providerId && !event.defaultPrevented && event.button === 1) {
          sendMeasurement(providerTouchEndpoint, { providerId, metric });
        }
      }}
    />
  );
}
