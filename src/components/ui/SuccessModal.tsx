"use client";

import Link from "next/link";
import { CheckCircle2, X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { Button, buttonVariants } from "./Button";

type ModalAction = {
  label: string;
  href?: string;
  onClick?: () => void;
};

interface SuccessModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  message: string;
  primaryAction?: ModalAction;
  secondaryAction?: ModalAction;
}

function Action({
  action,
  variant,
}: {
  action: ModalAction;
  variant: "primary" | "secondary";
}) {
  if (action.href) {
    return (
      <Link
        href={action.href}
        className={buttonVariants({ variant, size: "md" })}
      >
        {action.label}
      </Link>
    );
  }

  if (!action.onClick) return null;
  return (
    <Button variant={variant} type="button" onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

export function SuccessModal(props: SuccessModalProps) {
  if (!props.isOpen) return null;
  return <SuccessDialog {...props} />;
}

function SuccessDialog({
  onClose,
  title,
  message,
  primaryAction,
  secondaryAction,
}: SuccessModalProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const messageId = useId();

  useEffect(() => {
    const dialog = dialogRef.current;
    const previous = document.activeElement;
    if (!dialog) return;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (previous instanceof HTMLElement && previous.isConnected) {
        previous.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={messageId}
      className="fixed inset-0 m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md overflow-y-auto rounded-xl border border-[var(--line)] bg-white text-[var(--ink)] shadow-lg backdrop:bg-emerald-950/40"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClick={(event) => {
        if (event.target !== event.currentTarget) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        if (
          event.clientX < bounds.left ||
          event.clientX > bounds.right ||
          event.clientY < bounds.top ||
          event.clientY > bounds.bottom
        ) {
          onClose();
        }
      }}
    >
      <div className="p-5 sm:p-6">
        <div className="flex items-center justify-between gap-3">
          <CheckCircle2 aria-hidden="true" className="size-7 text-brand-800" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close confirmation"
            className="grid size-11 place-items-center rounded-md text-[var(--muted)] hover:bg-[var(--soft)]"
          >
            <X aria-hidden="true" className="size-5" />
          </button>
        </div>
        <h2 id={titleId} className="mt-2 text-xl font-bold tracking-tight">
          {title}
        </h2>
        <p id={messageId} className="mt-2 break-words text-[var(--muted)]">
          {message}
        </p>
        {(primaryAction || secondaryAction) && (
          <div className="mt-5 flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            {primaryAction && (
              <Action action={primaryAction} variant="primary" />
            )}
            {secondaryAction && (
              <Action action={secondaryAction} variant="secondary" />
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
