/**
 * Landlord Inquiries Dashboard
 *
 * Shows all inquiries/leads received by the landlord.
 * Features:
 * - List of all inquiries with status
 * - Quick actions (mark as contacted or record a viewing arranged directly)
 * - Filter by status, listing
 * - Real-time updates via WebSocket + polling fallback
 * - Badge count for new inquiries
 */

"use client";

import { Suspense, useState, useEffect, useCallback, useRef } from "react";
import {
  MessageSquare,
  Calendar,
  CheckCircle,
  Archive,
  Mail,
  Phone,
  ExternalLink,
  Filter,
  Search,
  Loader2,
  Inbox,
  Eye,
  ChevronDown,
  RefreshCw,
  Wifi,
  WifiOff,
} from "lucide-react";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { inquiryHighlight } from "@/lib/listings/inquiry-navigation";
import { toE164Kenyan, whatsappLink } from "@/lib/listings/phone";
import {
  useRealtimeInquiries,
  type RealtimeInquiry,
} from "@/hooks/useRealtimeInquiries";

interface Inquiry {
  id: string;
  listing_id: string;
  listing_title: string;
  listing_area: string;
  name: string;
  email: string | null;
  phone: string | null;
  message: string | null;
  request_viewing: boolean;
  preferred_viewing_time: string | null;
  preferred_viewing_day: string | null;
  status:
    | "new"
    | "viewed"
    | "contacted"
    | "viewing_scheduled"
    | "converted"
    | "archived";
  landlord_notes: string | null;
  source: string;
  created_at: string;
}

const STATUS_CONFIG = {
  new: { label: "New", color: "bg-orange-100 text-orange-700", icon: Inbox },
  viewed: { label: "Viewed", color: "bg-blue-100 text-blue-700", icon: Eye },
  contacted: {
    label: "Contacted",
    color: "bg-teal-100 text-teal-700",
    icon: CheckCircle,
  },
  viewing_scheduled: {
    label: "Viewing arranged",
    color: "bg-purple-100 text-purple-700",
    icon: Calendar,
  },
  converted: {
    label: "Converted",
    color: "bg-green-100 text-green-700",
    icon: CheckCircle,
  },
  archived: {
    label: "Archived",
    color: "bg-gray-100 text-gray-500",
    icon: Archive,
  },
};

/**
 * Fetch the landlord's inquiries. No React state: the two callers decide what to do
 * with the result, which is what lets the mount effect own a cancellable copy without
 * duplicating the request.
 */
async function loadInquiries(): Promise<Inquiry[]> {
  const response = await fetch("/api/landlord/inquiries");
  if (!response.ok) {
    throw new Error("Failed to fetch inquiries");
  }
  const data = await response.json();
  return data.inquiries || [];
}

export default function InquiriesPage() {
  return (
    <Suspense fallback={<InquiryLoading />}>
      <InquiryInboxLocation />
    </Suspense>
  );
}

function InquiryLoading() {
  return (
    <div className="flex min-h-[400px] items-center justify-center" role="status">
      <Loader2 aria-hidden="true" className="h-8 w-8 animate-spin text-teal-600" />
      <span className="sr-only">Loading inquiries</span>
    </div>
  );
}

function InquiryInboxLocation() {
  const params = useSearchParams();
  const highlight = inquiryHighlight(params.getAll("highlight"));
  return <InquiryInbox key={highlight ?? "inbox"} highlight={highlight} />;
}

function InquiryInbox({ highlight }: { highlight: string | null }) {
  const [inquiries, setInquiries] = useState<Inquiry[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedInquiry, setSelectedInquiry] = useState<Inquiry | null>(null);
  const [isUpdating, setIsUpdating] = useState<string | null>(null);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [linkedResult, setLinkedResult] = useState<"loading" | "unavailable" | "error" | null>(
    highlight === null ? null : highlight ? "loading" : "unavailable",
  );
  const [linkedAttempt, setLinkedAttempt] = useState(0);
  const manuallyOpened = useRef(false);
  const inboxHeading = useRef<HTMLHeadingElement>(null);
  const openTrigger = useRef<HTMLElement | null>(null);

  // Polling interval ref for cleanup
  const pollingIntervalRef = useRef<NodeJS.Timeout | null>(null);

  // Realtime subscription for instant new inquiry notifications
  const {
    isConnected: isRealtimeConnected,
    resetCount: resetNewInquiriesCount,
  } = useRealtimeInquiries({
    onNewInquiry: (newInquiry: RealtimeInquiry) => {
      // Add new inquiry to the top of the list optimistically
      const transformed: Inquiry = {
        id: newInquiry.id,
        listing_id: newInquiry.listing_id,
        listing_title: "New Listing", // Will be updated on next fetch
        listing_area: "",
        name: newInquiry.name,
        email: newInquiry.email,
        phone: newInquiry.phone,
        message: newInquiry.message,
        request_viewing: newInquiry.request_viewing,
        preferred_viewing_time: newInquiry.preferred_viewing_time,
        preferred_viewing_day: newInquiry.preferred_viewing_day,
        status: newInquiry.status as Inquiry["status"],
        landlord_notes: null,
        source: newInquiry.source || "listing_page",
        created_at: newInquiry.created_at,
      };

      setInquiries((prev) => {
        // Check if inquiry already exists
        if (prev.some((i) => i.id === newInquiry.id)) {
          return prev;
        }
        return [transformed, ...prev];
      });

      // Show toast notification (browser notification if permitted)
      if (typeof window !== "undefined" && "Notification" in window) {
        if (Notification.permission === "granted") {
          new Notification("New Inquiry!", {
            body: `${newInquiry.name} sent you an inquiry`,
            icon: "/logo/mitasafi-icon.png",
          });
        }
      }
    },
  });

  const fetchInquiries = useCallback(async (showRefreshIndicator = false) => {
    if (showRefreshIndicator) {
      setIsRefreshing(true);
    }
    try {
      setInquiries(await loadInquiries());
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load inquiries");
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!highlight) return;
    const controller = new AbortController();

    async function openLinkedInquiry() {
      try {
        const response = await fetch(`/api/landlord/inquiries/${highlight}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        if (!response.ok) {
          setLinkedResult(response.status === 404 || response.status === 401
            ? "unavailable"
            : "error");
          return;
        }
        const data: { inquiry?: Inquiry } = await response.json();
        if (controller.signal.aborted) return;
        if (data.inquiry?.id !== highlight) {
          setLinkedResult("unavailable");
          return;
        }
        if (!manuallyOpened.current) setSelectedInquiry(data.inquiry);
        setLinkedResult(null);
      } catch {
        if (!controller.signal.aborted) setLinkedResult("error");
      }
    }

    void openLinkedInquiry();
    return () => controller.abort();
  }, [highlight, linkedAttempt]);

  /**
   * The first load, owned by the effect that performs it.
   *
   * This used to be a bare `fetchInquiries()` in the effect body, which is what
   * react-hooks/set-state-in-effect reported. Two things are different now, and only
   * one of them is about the lint rule.
   *
   * The substantive one: this request had no cancellation. A landlord who opened the
   * page and navigated away before it returned had setInquiries, setLastRefresh and
   * setIsLoading all fire against an unmounted component — the same class of defect
   * the payment form's polling chain had. The `cancelled` flag the cleanup sets is
   * checked after the await, which is the only place it can be checked usefully:
   * while a request is in flight there is nothing else to cancel.
   *
   * The HTTP call itself lives in loadInquiries(), outside the component, so the
   * polling and manual-refresh paths above share it rather than duplicating it.
   *
   * NOT done, deliberately: wrapping the old `fetchInquiries()` call in an inner async
   * IIFE also silences the rule, and changes nothing whatsoever about when state is
   * written. Checked directly against the rule. That is laundering a warning rather
   * than answering it.
   */
  useEffect(() => {
    let cancelled = false;

    async function loadFirstPage() {
      try {
        const list = await loadInquiries();
        if (cancelled) return;
        setInquiries(list);
        setError(null);
      } catch (err) {
        if (cancelled) return;
        setError(
          err instanceof Error ? err.message : "Failed to load inquiries",
        );
      } finally {
        if (!cancelled) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    }

    void loadFirstPage();

    // Request notification permission for browser notifications
    if (typeof window !== "undefined" && "Notification" in window) {
      if (Notification.permission === "default") {
        Notification.requestPermission();
      }
    }

    return () => {
      cancelled = true;
    };
  }, []);

  // Polling fallback: refresh every 30 seconds when realtime isn't connected
  // This ensures data stays fresh even if WebSocket connection fails
  useEffect(() => {
    // Clear any existing interval
    if (pollingIntervalRef.current) {
      clearInterval(pollingIntervalRef.current);
      pollingIntervalRef.current = null;
    }

    // Only poll if realtime is not connected
    if (!isRealtimeConnected && !isLoading) {
      pollingIntervalRef.current = setInterval(() => {
        fetchInquiries(false); // Silent refresh
      }, 30000); // 30 seconds
    }

    return () => {
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    };
  }, [isRealtimeConnected, isLoading, fetchInquiries]);

  // Reset new inquiries count when user views the page
  useEffect(() => {
    resetNewInquiriesCount();
  }, [resetNewInquiriesCount]);

  const updateStatus = async (inquiryId: string, newStatus: string) => {
    setIsUpdating(inquiryId);
    setUpdateError(null);
    try {
      const response = await fetch(`/api/landlord/inquiries/${inquiryId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: newStatus }),
      });

      if (!response.ok) {
        setUpdateError(inquiryId);
      } else {
        setInquiries((prev) =>
          prev.map((inq) =>
            inq.id === inquiryId
              ? { ...inq, status: newStatus as Inquiry["status"] }
              : inq,
          ),
        );
        setSelectedInquiry((prev) =>
          prev?.id === inquiryId
            ? { ...prev, status: newStatus as Inquiry["status"] }
            : prev,
        );
      }
    } catch {
      setUpdateError(inquiryId);
    } finally {
      setIsUpdating(null);
    }
  };

  function openInquiry(inquiry: Inquiry, trigger?: HTMLElement) {
    manuallyOpened.current = true;
    openTrigger.current = trigger ?? null;
    setUpdateError(null);
    setSelectedInquiry(inquiry);
    if (inquiry.status === "new") void updateStatus(inquiry.id, "viewed");
  }

  function closeInquiry() {
    setSelectedInquiry(null);
    (openTrigger.current ?? inboxHeading.current)?.focus();
    openTrigger.current = null;
  }

  // Filter inquiries
  const filteredInquiries = inquiries.filter((inq) => {
    if (statusFilter !== "all" && inq.status !== statusFilter) return false;
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      return (
        inq.name.toLowerCase().includes(query) ||
        inq.listing_title.toLowerCase().includes(query) ||
        inq.email?.toLowerCase().includes(query) ||
        inq.phone?.includes(query)
      );
    }
    return true;
  });

  // Stats
  const stats = {
    total: inquiries.length,
    new: inquiries.filter((i) => i.status === "new").length,
    viewingScheduled: inquiries.filter((i) => i.status === "viewing_scheduled")
      .length,
    converted: inquiries.filter((i) => i.status === "converted").length,
  };

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    if (!Number.isFinite(date.getTime())) return "Date unavailable";
    const now = new Date();
    const diff = now.getTime() - date.getTime();
    const hours = Math.floor(diff / (1000 * 60 * 60));
    const days = Math.floor(hours / 24);

    if (hours < 1) return "Just now";
    if (hours < 24) return `${hours}h ago`;
    if (days < 7) return `${days}d ago`;
    return date.toLocaleDateString("en-KE", { month: "short", day: "numeric" });
  };

  const content = isLoading ? <InquiryLoading /> : error ? (
      <div className="flex flex-col items-center justify-center min-h-[400px] text-center">
        <MessageSquare className="w-12 h-12 text-gray-400 mb-4" />
        <h3 className="text-lg font-semibold text-gray-900 mb-2">
          Unable to load inquiries
        </h3>
        <p className="text-gray-500 mb-4">{error}</p>
        <button
          onClick={() => {
            setError(null);
            setIsLoading(true);
            fetchInquiries();
          }}
          className="text-teal-600 hover:text-teal-700 font-medium"
        >
          Try again
        </button>
      </div>
  ) : (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Header */}
      <div className="mb-8 flex items-start justify-between">
        <div>
          <h1 ref={inboxHeading} tabIndex={-1} className="text-2xl font-bold text-gray-900">
            Inquiries
          </h1>
          <p className="text-gray-500 mt-1">
            Manage leads and tenant inquiries
          </p>
        </div>

        {/* Connection status & refresh */}
        <div className="flex items-center gap-3">
          {/* Connection indicator */}
          <div
            className={cn(
              "flex items-center gap-1.5 px-2 py-1 rounded-full text-xs font-medium",
              isRealtimeConnected
                ? "bg-green-100 text-green-700"
                : "bg-gray-100 text-gray-600",
            )}
          >
            {isRealtimeConnected ? (
              <>
                <Wifi className="w-3 h-3" />
                <span className="hidden sm:inline">Live</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3 h-3" />
                <span className="hidden sm:inline">Polling</span>
              </>
            )}
          </div>

          {/* Manual refresh button */}
          {/* The label is hidden below sm:, so without aria-label this was
              an unnamed 30px icon button on a phone. */}
          <button
            onClick={() => fetchInquiries(true)}
            disabled={isRefreshing}
            aria-label="Refresh inquiries"
            className={cn(
              "flex items-center justify-center gap-1.5 px-3 min-h-[44px] min-w-[44px] rounded-lg text-sm font-medium transition-colors",
              "border border-gray-300 hover:bg-gray-50",
              isRefreshing && "opacity-50 cursor-not-allowed",
            )}
          >
            <RefreshCw
              className={cn("w-4 h-4", isRefreshing && "animate-spin")}
            />
            <span className="hidden sm:inline">Refresh</span>
          </button>
        </div>
      </div>

      {linkedResult === "loading" && (
        <p className="mb-4 text-sm text-gray-600" role="status">
          Opening the linked inquiry…
        </p>
      )}
      {(linkedResult === "unavailable" || linkedResult === "error") && (
        <div className="mb-4 rounded-lg border border-gray-200 bg-gray-50 p-4 text-sm text-gray-800" role="alert">
          <p>This inquiry couldn’t be opened. You can still browse your inquiries.</p>
          {linkedResult === "error" && (
            <button
              type="button"
              className="min-h-11 font-semibold text-teal-700 underline underline-offset-4"
              onClick={() => {
                manuallyOpened.current = false;
                setLinkedResult("loading");
                setLinkedAttempt((attempt) => attempt + 1);
              }}
            >
              Try inquiry link again
            </button>
          )}
        </div>
      )}

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-8">
        <div className="bg-white rounded-xl p-4 border border-gray-200">
          <div className="text-2xl font-bold text-gray-900">{stats.total}</div>
          <div className="text-sm text-gray-500">Total Inquiries</div>
        </div>
        <div className="bg-orange-50 rounded-xl p-4 border border-orange-200">
          <div className="text-2xl font-bold text-orange-700">{stats.new}</div>
          <div className="text-sm text-orange-600">New (Unread)</div>
        </div>
        <div className="bg-purple-50 rounded-xl p-4 border border-purple-200">
          <div className="text-2xl font-bold text-purple-700">
            {stats.viewingScheduled}
          </div>
          <div className="text-sm text-purple-600">Viewings arranged</div>
        </div>
        <div className="bg-green-50 rounded-xl p-4 border border-green-200">
          <div className="text-2xl font-bold text-green-700">
            {stats.converted}
          </div>
          <div className="text-sm text-green-600">Converted</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-4 mb-6">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
          <input
            type="text"
            placeholder="Name, email, phone or listing"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full pl-10 pr-4 min-h-[44px] border border-gray-300 rounded-lg focus:ring-2 focus:ring-teal-500 focus:border-teal-500"
          />
        </div>
        <div className="relative">
          <Filter className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400" />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter inquiries by status"
            className="w-full appearance-none pl-10 pr-10 min-h-[44px] border border-gray-300 rounded-lg bg-white focus:ring-2 focus:ring-teal-500 focus:border-teal-500"
          >
            <option value="all">All</option>
            <option value="new">New</option>
            <option value="viewed">Viewed</option>
            <option value="contacted">Contacted</option>
            <option value="viewing_scheduled">Viewing arranged</option>
            <option value="converted">Converted</option>
            <option value="archived">Archived</option>
          </select>
          <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400 pointer-events-none" />
        </div>
      </div>

      {/* Inquiries List */}
      {filteredInquiries.length === 0 ? (
        <div className="bg-white rounded-xl border border-gray-200 p-12 text-center">
          <Inbox className="w-12 h-12 text-gray-400 mx-auto mb-4" />
          <h3 className="text-lg font-semibold text-gray-900 mb-2">
            {inquiries.length === 0
              ? "No inquiries yet"
              : "No matching inquiries"}
          </h3>
          <p className="text-gray-500">
            {inquiries.length === 0
              ? "When tenants contact you about your listings, they'll appear here."
              : "Try adjusting your search or filters."}
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-xl border border-gray-200 overflow-hidden">
          <div className="divide-y divide-gray-100">
            {filteredInquiries.map((inquiry) => {
              const StatusIcon = STATUS_CONFIG[inquiry.status].icon;
              const whatsapp = whatsappLink(inquiry.phone);
              return (
                <div
                  key={inquiry.id}
                  className={cn(
                    "p-4 sm:p-6 hover:bg-gray-50 cursor-pointer transition-colors",
                    inquiry.status === "new" && "bg-orange-50/50",
                    selectedInquiry?.id === inquiry.id && "bg-teal-50",
                  )}
                  onClick={() => openInquiry(inquiry)}
                >
                  <div className="flex items-start gap-4">
                    {/* Avatar */}
                    <div
                      className={cn(
                        "w-10 h-10 rounded-full flex items-center justify-center flex-shrink-0",
                        inquiry.status === "new"
                          ? "bg-orange-100"
                          : "bg-gray-100",
                      )}
                    >
                      <span className="text-lg font-medium text-gray-700">
                        {inquiry.name.charAt(0).toUpperCase()}
                      </span>
                    </div>

                    {/* Content */}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 mb-1">
                        <h3 className="font-semibold text-gray-900 truncate">
                          {inquiry.name}
                        </h3>
                        <span
                          className={cn(
                            "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium",
                            STATUS_CONFIG[inquiry.status].color,
                          )}
                        >
                          <StatusIcon className="w-3 h-3" />
                          {STATUS_CONFIG[inquiry.status].label}
                        </span>
                      </div>

                      <p className="text-sm text-gray-500 mb-2">
                        Interested in{" "}
                        <Link
                          href={`/listings/${inquiry.listing_id}`}
                          className="text-teal-600 hover:underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {inquiry.listing_title}
                        </Link>
                        {" · "}
                        {inquiry.listing_area}
                      </p>

                      {inquiry.message && (
                        <p className="text-sm text-gray-600 line-clamp-2 mb-2">
                          &quot;{inquiry.message}&quot;
                        </p>
                      )}

                      {inquiry.request_viewing && (
                        <div className="flex items-center gap-1 text-sm text-purple-600">
                          <Calendar className="w-4 h-4" />
                          Viewing requested (
                          {inquiry.preferred_viewing_time || "any time"})
                        </div>
                      )}
                      <button
                        type="button"
                        aria-label={`Open inquiry from ${inquiry.name}`}
                        className="min-h-11 rounded text-sm font-semibold text-teal-700 underline underline-offset-4"
                        onClick={(event) => {
                          event.stopPropagation();
                          openInquiry(inquiry, event.currentTarget);
                        }}
                      >
                        Details
                      </button>
                    </div>

                    {/* Right side */}
                    <div className="text-right flex-shrink-0">
                      <div className="text-sm text-gray-500 mb-2">
                        {formatDate(inquiry.created_at)}
                      </div>

                      {/* Quick actions */}
                      <div className="flex items-center gap-2">
                        {inquiry.email && (
                          <a
                            href={`mailto:${inquiry.email}`}
                            onClick={(e) => e.stopPropagation()}
                            className="p-2 text-gray-400 hover:text-teal-600 hover:bg-teal-50 rounded-lg transition-colors"
                            title="Send email"
                          >
                            <Mail className="w-4 h-4" />
                          </a>
                        )}
                        {whatsapp && (
                          <a
                            href={whatsapp}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="p-2 text-gray-400 hover:text-green-600 hover:bg-green-50 rounded-lg transition-colors"
                            title="WhatsApp"
                          >
                            <Phone className="w-4 h-4" />
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

    </div>
  );

  return (
    <>
      {content}
      {selectedInquiry && (
        <InquiryDetailPanel
          inquiry={selectedInquiry}
          onClose={closeInquiry}
          onUpdateStatus={(status) => updateStatus(selectedInquiry.id, status)}
          isUpdating={isUpdating === selectedInquiry.id}
          updateFailed={updateError === selectedInquiry.id}
        />
      )}
    </>
  );
}

// Detail Panel Component
function InquiryDetailPanel({
  inquiry,
  onClose,
  onUpdateStatus,
  isUpdating,
  updateFailed,
}: {
  inquiry: Inquiry;
  onClose: () => void;
  onUpdateStatus: (status: string) => void;
  isUpdating: boolean;
  updateFailed: boolean;
}) {
  const StatusIcon = STATUS_CONFIG[inquiry.status].icon;
  const dialog = useRef<HTMLDialogElement>(null);
  const phone = toE164Kenyan(inquiry.phone);
  const whatsapp = whatsappLink(inquiry.phone);
  function closeDialog() {
    dialog.current?.close();
    onClose();
  }

  useEffect(() => {
    const panel = dialog.current;
    if (!panel?.open) panel?.showModal();
    return () => {
      if (panel?.open) panel.close();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      aria-labelledby="inquiry-detail-title"
      className="fixed inset-y-0 right-0 left-auto m-0 h-[100dvh] max-h-[100dvh] w-full max-w-md overflow-hidden border-0 bg-white p-0 text-gray-900 shadow-xl backdrop:bg-black/50"
      onCancel={(event) => {
        event.preventDefault();
        closeDialog();
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) {
          closeDialog();
        }
      }}
    >
      <div className="flex h-full flex-col">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-gray-200 px-4 py-2">
          <h2 id="inquiry-detail-title" className="text-lg font-semibold text-gray-900">
            Inquiry details
          </h2>
          <button
            type="button"
            onClick={closeDialog}
            aria-label="Close inquiry"
            className="min-h-11 min-w-11 rounded-lg text-gray-600 hover:bg-gray-100"
          >
            ✕
          </button>
        </div>

        {/* Content */}
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overscroll-contain p-4">
          {/* Contact Info */}
          <div>
            <div className="flex items-center gap-3 mb-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-teal-100">
                <span className="text-xl font-medium text-teal-700">
                  {inquiry.name.charAt(0).toUpperCase()}
                </span>
              </div>
              <div>
                <h3 className="font-semibold text-gray-900 [overflow-wrap:anywhere]">{inquiry.name}</h3>
                <span
                  className={cn(
                    "inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium",
                    STATUS_CONFIG[inquiry.status].color,
                  )}
                >
                  <StatusIcon className="w-3 h-3" />
                  {STATUS_CONFIG[inquiry.status].label}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              {inquiry.email && (
                <a
                  href={`mailto:${inquiry.email}`}
                  className="flex min-h-11 items-center gap-2 text-sm text-gray-700 hover:text-teal-700 [overflow-wrap:anywhere]"
                >
                  <Mail className="w-4 h-4" />
                  {inquiry.email}
                </a>
              )}
              {phone && (
                <a
                  href={`tel:${phone}`}
                  className="flex min-h-11 items-center gap-2 text-sm text-gray-700 hover:text-teal-700"
                >
                  <Phone className="w-4 h-4" />
                  {phone}
                </a>
              )}
            </div>
          </div>

          {/* Listing */}
          <div className="bg-gray-50 rounded-lg p-4">
            <p className="text-sm text-gray-500 mb-1">Interested in</p>
            <Link
              href={`/listings/${inquiry.listing_id}`}
              className="font-medium text-teal-600 hover:underline flex items-center gap-1"
            >
              {inquiry.listing_title}
              <ExternalLink className="w-4 h-4" />
            </Link>
            <p className="text-sm text-gray-500 mt-1">
              📍 {inquiry.listing_area}
            </p>
          </div>

          {/* Message */}
          {inquiry.message && (
            <div>
              <h4 className="text-sm font-medium text-gray-700 mb-2">
                Message
              </h4>
              <p className="rounded-lg bg-gray-50 p-4 text-sm whitespace-pre-wrap text-gray-700 [overflow-wrap:anywhere]">
                {inquiry.message}
              </p>
            </div>
          )}

          {/* Viewing Request */}
          {inquiry.request_viewing && (
            <div className="bg-purple-50 rounded-lg p-4">
              <div className="flex items-center gap-2 text-purple-700 font-medium mb-2">
                <Calendar className="w-5 h-5" />
                Viewing Requested
              </div>
              <div className="text-sm text-purple-600">
                <p>
                  Preferred time:{" "}
                  <strong>{inquiry.preferred_viewing_time || "Any"}</strong>
                </p>
                <p>
                  Preferred day:{" "}
                  <strong>{inquiry.preferred_viewing_day || "Any"}</strong>
                </p>
              </div>
            </div>
          )}

          {/* Meta */}
          <div className="text-sm text-gray-500">
            <p>
              Received: {new Date(inquiry.created_at).toLocaleString("en-KE")}
            </p>
            <p>Source: {inquiry.source.replace("_", " ")}</p>
          </div>
        </div>

        {/* Actions */}
        <div className="p-4 border-t border-gray-200 space-y-3">
          {/* Quick Contact */}
          <div className="flex gap-2">
            {inquiry.email && (
              <a
                href={`mailto:${inquiry.email}?subject=Re: ${encodeURIComponent(inquiry.listing_title)}`}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 bg-teal-600 text-white rounded-lg hover:bg-teal-700 transition-colors"
              >
                <Mail className="w-4 h-4" />
                Email
              </a>
            )}
            {whatsapp && (
              <a
                href={`${whatsapp}?text=${encodeURIComponent(`Hi ${inquiry.name}, thank you for your interest in ${inquiry.listing_title}!`)}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-green-700 py-2.5 text-white transition-colors hover:bg-green-800"
              >
                <Phone className="w-4 h-4" />
                WhatsApp
              </a>
            )}
          </div>

          {/* Status Update */}
          {updateFailed && (
            <p role="alert" className="text-sm text-red-700">
              The inquiry status couldn’t be updated. Try again.
            </p>
          )}
          {inquiry.status !== "viewing_scheduled" && (
            <p id="inquiry-viewing-note" className="text-sm text-gray-600">
              Arrange the viewing directly with the inquirer, then record it here.
            </p>
          )}
          <div className="flex gap-2 flex-wrap">
            {inquiry.status !== "contacted" && (
              <button
                onClick={() => onUpdateStatus("contacted")}
                disabled={isUpdating}
                className="flex-1 py-2 px-3 text-sm border border-gray-300 rounded-lg hover:bg-gray-50 disabled:opacity-50"
              >
                {isUpdating ? (
                  <Loader2 className="w-4 h-4 animate-spin mx-auto" />
                ) : (
                  "Mark Contacted"
                )}
              </button>
            )}
            {inquiry.status !== "viewing_scheduled" && (
              <button
                onClick={() => onUpdateStatus("viewing_scheduled")}
                disabled={isUpdating}
                aria-describedby="inquiry-viewing-note"
                className="min-h-11 flex-1 rounded-lg border border-purple-300 px-3 py-2 text-sm text-purple-700 hover:bg-purple-50 disabled:opacity-50"
              >
                {isUpdating ? (
                  <Loader2 className="w-4 h-4 animate-spin mx-auto" />
                ) : (
                  "Mark viewing arranged"
                )}
              </button>
            )}
            {inquiry.status !== "converted" && (
              <button
                onClick={() => onUpdateStatus("converted")}
                disabled={isUpdating}
                className="flex-1 py-2 px-3 text-sm border border-green-300 text-green-700 rounded-lg hover:bg-green-50 disabled:opacity-50"
              >
                {isUpdating ? (
                  <Loader2 className="w-4 h-4 animate-spin mx-auto" />
                ) : (
                  "Mark Converted"
                )}
              </button>
            )}
            {inquiry.status !== "archived" && (
              <button
                onClick={() => onUpdateStatus("archived")}
                disabled={isUpdating}
                className="py-2 px-3 text-sm text-gray-500 hover:bg-gray-100 rounded-lg disabled:opacity-50"
              >
                Archive
              </button>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
}
