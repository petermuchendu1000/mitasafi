"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Check, CircleAlert, Info, X } from "lucide-react";
import { cn } from "@/lib/utils";

type ToastType = "success" | "error" | "warning" | "info";

interface Toast {
  id: string;
  type: ToastType;
  title: string;
  message?: string;
  duration?: number;
}

interface ToastContextValue {
  toasts: Toast[];
  showToast: (toast: Omit<Toast, "id">) => void;
  dismissToast: (id: string) => void;
  success: (title: string, message?: string) => void;
  error: (title: string, message?: string) => void;
  warning: (title: string, message?: string) => void;
  info: (title: string, message?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function useToast() {
  const context = useContext(ToastContext);
  if (!context) throw new Error("useToast must be used within a ToastProvider");
  return context;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [announcement, setAnnouncement] = useState<Toast | null>(null);

  const dismissToast = useCallback((id: string) => {
    setToasts((previous) => previous.filter((entry) => entry.id !== id));
  }, []);

  const showToast = useCallback((toast: Omit<Toast, "id">) => {
    const entry = {
      ...toast,
      id: Date.now() + "-" + Math.random().toString(36).slice(2),
    };
    setToasts((previous) => [...previous, entry]);
    setAnnouncement(entry);
  }, []);

  const success = useCallback(
    (title: string, message?: string) => {
      showToast({ type: "success", title, message });
    },
    [showToast],
  );

  const error = useCallback(
    (title: string, message?: string) => {
      showToast({ type: "error", title, message, duration: 6000 });
    },
    [showToast],
  );

  const warning = useCallback(
    (title: string, message?: string) => {
      showToast({ type: "warning", title, message });
    },
    [showToast],
  );

  const info = useCallback(
    (title: string, message?: string) => {
      showToast({ type: "info", title, message });
    },
    [showToast],
  );

  const announcementText = announcement
    ? [announcement.title, announcement.message].filter(Boolean).join(" ")
    : "";

  return (
    <ToastContext.Provider
      value={{ toasts, showToast, dismissToast, success, error, warning, info }}
    >
      {children}
      <div className="sr-only" role="status" aria-atomic="true">
        {announcement && announcement.type !== "error" && (
          <span key={announcement.id}>{announcementText}</span>
        )}
      </div>
      <div className="sr-only" role="alert" aria-atomic="true">
        {announcement?.type === "error" && (
          <span key={announcement.id}>{announcementText}</span>
        )}
      </div>
      {toasts.length > 0 && (
        <div className="pointer-events-none fixed inset-x-3 top-3 z-[60] mx-auto grid max-w-md gap-2 sm:inset-x-auto sm:right-5 sm:left-auto sm:top-5 sm:w-[min(28rem,calc(100%-2.5rem))]">
          {toasts.map((toast) => (
            <ToastItem key={toast.id} toast={toast} onDismiss={dismissToast} />
          ))}
        </div>
      )}
    </ToastContext.Provider>
  );
}

const toastAppearance = {
  success: { icon: Check, color: "text-brand-800 border-s-brand-700" },
  error: { icon: CircleAlert, color: "text-red-700 border-s-red-700" },
  warning: { icon: CircleAlert, color: "text-amber-800 border-s-amber-700" },
  info: { icon: Info, color: "text-slate-700 border-s-slate-600" },
};

function ToastItem({
  toast,
  onDismiss,
}: {
  toast: Toast;
  onDismiss: (id: string) => void;
}) {
  const { id, duration = 3500 } = toast;
  const [hovering, setHovering] = useState(false);
  const [focused, setFocused] = useState(false);
  const paused = hovering || focused;

  useEffect(() => {
    if (paused || duration <= 0) return;
    const timer = window.setTimeout(() => onDismiss(id), duration);
    return () => window.clearTimeout(timer);
  }, [duration, id, onDismiss, paused]);

  const { icon: Icon, color } = toastAppearance[toast.type];

  return (
    <div
      className={cn(
        "pointer-events-auto grid min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-2 rounded-lg border border-s-[3px] border-[var(--line)] bg-white py-2 pl-3 pr-1.5 shadow-md",
        color,
      )}
      onPointerEnter={() => setHovering(true)}
      onPointerLeave={() => setHovering(false)}
      onFocus={() => setFocused(true)}
      onBlur={() => setFocused(false)}
    >
      <Icon aria-hidden="true" className="mt-2 size-5 shrink-0" />
      <div className="min-w-0 break-words py-1.5 text-[var(--ink)]">
        <p className="text-sm font-semibold">{toast.title}</p>
        {toast.message && (
          <p className="mt-0.5 text-sm text-[var(--muted)]">{toast.message}</p>
        )}
      </div>
      <button
        type="button"
        aria-label="Dismiss notification"
        onClick={() => onDismiss(id)}
        className="grid size-11 place-items-center rounded-md text-[var(--muted)] hover:bg-[var(--soft)]"
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  );
}

export { ToastContext };
export type { Toast, ToastType };
