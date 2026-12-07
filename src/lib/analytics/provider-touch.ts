export const providerTouchEndpoint = "/api/analytics/provider-touch";

export const providerTouchMetrics = [
  "profile_view",
  "service_view",
  "request_form_open",
  "call_intent",
  "whatsapp_intent",
] as const;

export type ProviderTouchMetric = (typeof providerTouchMetrics)[number];
