"use client";

import { ArrowUpRight } from "lucide-react";
import {
  SOCIAL_HOVER_COLOR_MAP,
  SOCIAL_ICON_MAP,
} from "@/components/ui/SocialIcons";
import { socialDestination } from "@/lib/analytics/social-links";
import { sendMeasurement } from "@/lib/analytics/use-analytics";
import type { SocialPlatformKey } from "@/types/provider-profile";

interface SocialLinksSectionProps {
  providerId: string;
  socialEntries: [string, string][];
  labelMap: Record<string, string>;
}

export function SocialLinksSection({
  providerId,
  socialEntries,
  labelMap,
}: SocialLinksSectionProps) {
  const links = socialEntries.flatMap(([key, value]) => {
    const destination = socialDestination(value);
    return destination ? [{ key, destination }] : [];
  });
  if (!links.length) return null;

  return (
    <div className="rounded-[15px] border border-gray-200 bg-white px-4 py-3 sm:px-5">
      <h3 className="mb-1 text-sm font-semibold text-gray-900">Find online</h3>
      <div>
        {links.map(({ key, destination }) => {
          const Icon = SOCIAL_ICON_MAP[key as SocialPlatformKey];
          const hoverColorClass =
            SOCIAL_HOVER_COLOR_MAP[key as SocialPlatformKey];
          return (
            <a
              key={key}
              href={destination.href}
              onClick={() =>
                sendMeasurement("/api/social-click", {
                  provider_id: providerId,
                  platform: key,
                })
              }
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Visit ${labelMap[key] || key}`}
              className="group/social flex min-h-11 items-center justify-between gap-2 rounded-md px-1.5 text-sm hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500/60 transition-colors"
            >
              <span className="flex items-center gap-2.5 text-slate-600 group-hover/social:text-slate-900 transition-colors">
                {Icon && (
                  <Icon
                    aria-hidden="true"
                    className={`w-4 h-4 text-slate-600 transition-colors ${hoverColorClass}`}
                  />
                )}
                {labelMap[key] || key}
              </span>
              <ArrowUpRight
                aria-hidden="true"
                className="w-3.5 h-3.5 text-slate-400 group-hover/social:text-teal-700 transition-colors"
              />
            </a>
          );
        })}
      </div>
    </div>
  );
}
