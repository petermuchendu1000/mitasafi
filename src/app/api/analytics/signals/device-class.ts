import type { MarketplaceEngagementDevice } from "@/lib/analytics/engagement";

const outsideWebDeviceClasses =
  /bot\b|crawler|spider|slurp|headlesschrome|lighthouse|facebookexternalhit|\b(?:curl|wget)\/|\b(?:smart[ -]?tv|hbbtv|googletv|appletv|android tv|bravia|netcast|viera|roku|crkey|aft[a-z0-9]+|xbox|playstation|nintendo|watchos)\b/i;

export function measurementDevice(
  headers: Headers,
): MarketplaceEngagementDevice {
  const agent = headers.get("user-agent") ?? "";
  if (agent.length > 1024 || outsideWebDeviceClasses.test(agent))
    return "unknown";

  const mobile = headers.get("sec-ch-ua-mobile");
  const platform = headers.get("sec-ch-ua-platform");

  // Explicit device families beat compatibility tokens such as Android in a
  // Windows Phone agent or Mobile Safari in an iPad agent.
  if (/\b(?:ipad|tablet|kindle|playbook)\b/i.test(agent)) return "tablet";
  if (
    /\b(?:iphone|ipod|windows phone|iemobile|blackberry|bb10|opera mobi)\b/i.test(
      agent,
    )
  )
    return "phone";

  // Chromium exposes these two low-entropy hints on supported platforms.
  // Older browsers can often distinguish Android handsets by the Mobile token.
  const androidAgent = /\bandroid\b/i.test(agent);
  if (platform === '"Android"' || androidAgent) {
    if (mobile === "?1") return "phone";
    if (mobile === "?0") return "tablet";
    if (androidAgent) return /\bmobile\b/i.test(agent) ? "phone" : "tablet";
  }

  if (mobile === "?1" || /\bmobile\b/i.test(agent)) return "phone";
  if (
    /^"(?:Windows|macOS|Linux|Chrome OS)"$/.test(platform ?? "") ||
    /\b(?:windows nt|macintosh|x11|cros)\b/i.test(agent)
  )
    return "desktop";

  return "unknown";
}
