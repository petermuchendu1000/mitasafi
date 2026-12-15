/**
 * Share Menu Component
 *
 * Share button with dropdown menu for sharing listings.
 * Options: Copy Link and WhatsApp
 *
 * Both options work without login.
 */

"use client";

import { useState, useRef, useEffect } from "react";
import { Share2, Copy, MessageCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/components/ui/Toast";
import { trackJourneyOutbound } from "@/lib/analytics/journey-browser";

interface ShareMenuProps {
  listingId: string;
  listingTitle: string;
  listingUrl?: string;
  variant?: "icon" | "button";
  size?: "sm" | "md" | "lg";
  className?: string;
}

export function ShareMenu({
  listingId,
  listingTitle,
  listingUrl,
  variant = "icon",
  size = "md",
  className,
}: ShareMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const toast = useToast();
  const menuRef = useRef<HTMLDivElement>(null);

  // Get the full URL
  const fullUrl =
    listingUrl ||
    (typeof window !== "undefined"
      ? `${window.location.origin}/listings/${listingId}`
      : `/listings/${listingId}`);

  // WhatsApp share URL
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(`Check out this listing on MitaSafi: ${listingTitle}\n${fullUrl}`)}`;

  // Close menu when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    };

    if (isOpen) {
      document.addEventListener("mousedown", handleClickOutside);
    }

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
    };
  }, [isOpen]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(fullUrl);
      toast.success("Link copied!", "Share it with anyone");
      setIsOpen(false);
    } catch {
      // Fallback for older browsers
      const textArea = document.createElement("textarea");
      textArea.value = fullUrl;
      document.body.appendChild(textArea);
      textArea.select();
      document.execCommand("copy");
      document.body.removeChild(textArea);
      toast.success("Link copied!", "Share it with anyone");
      setIsOpen(false);
    }
  };

  const handleWhatsApp = () => {
    trackJourneyOutbound("social");
    // window.open keeps a window.opener handle on this page unless noopener
    // is passed. A target="_blank" anchor drops it on its own; this does not.
    window.open(whatsappUrl, "_blank", "noopener");
    setIsOpen(false);
  };

  const sizeClasses = {
    sm: { button: "w-8 h-8", icon: "w-4 h-4" },
    md: { button: "w-10 h-10", icon: "w-5 h-5" },
    lg: { button: "w-12 h-12", icon: "w-6 h-6" },
  };

  return (
    <div ref={menuRef} className={cn("relative", className)}>
      {/* Trigger Button */}
      {variant === "icon" ? (
        <button
          onClick={() => setIsOpen(!isOpen)}
          className={cn(
            "flex items-center justify-center rounded-full transition-all",
            "bg-white/90 backdrop-blur-sm hover:bg-white shadow-md hover:shadow-lg",
            "focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2",
            sizeClasses[size].button,
          )}
          aria-label="Share listing"
        >
          <Share2 className={cn(sizeClasses[size].icon, "text-gray-600")} />
        </button>
      ) : (
        <button
          onClick={() => setIsOpen(!isOpen)}
          className={cn(
            "flex items-center gap-2 px-4 py-2 rounded-xl transition-all",
            "bg-white border border-gray-200 text-gray-700",
            "hover:bg-gray-50 hover:border-gray-300",
            "focus:outline-none focus:ring-2 focus:ring-brand-500 focus:ring-offset-2",
          )}
          aria-label="Share listing"
        >
          <Share2 className="w-5 h-5" />
          <span>Share</span>
        </button>
      )}

      {/* Dropdown Menu */}
      {isOpen && (
        <div className="absolute right-0 mt-2 w-56 bg-white rounded-xl shadow-lg border border-gray-100 py-2 z-50 animate-fade-in">
          <button
            onClick={handleCopyLink}
            className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 transition-colors text-left"
          >
            <Copy className="w-5 h-5 text-gray-500" />
            <div>
              <p className="font-medium text-gray-900">Copy Link</p>
              <p className="text-xs text-gray-500">Share anywhere</p>
            </div>
          </button>

          <button
            onClick={handleWhatsApp}
            className="w-full flex items-center gap-3 px-4 py-3 hover:bg-gray-50 transition-colors text-left"
          >
            <MessageCircle className="w-5 h-5 text-green-600" />
            <div>
              <p className="font-medium text-gray-900">WhatsApp</p>
              <p className="text-xs text-gray-500">Send to contacts</p>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}

export default ShareMenu;
