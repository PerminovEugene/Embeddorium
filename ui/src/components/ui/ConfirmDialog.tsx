import React from "react";
import { Button } from "./Button";
import { ErrorBanner } from "./states";

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  // What will happen, stated plainly. Name the thing being destroyed.
  message: React.ReactNode;
  confirmLabel?: string;
  // Styles the confirm action as destructive.
  destructive?: boolean;
  busy?: boolean;
  // A failed confirm attempt (e.g. a server rejection). Rendered inline so the
  // reason stays visible with the dialog still open, letting the user retry or
  // cancel once they understand what blocked the action.
  error?: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Modal confirmation for irreversible actions, replacing `window.confirm`
 * so destructive steps are styled, labelled and keyboard-navigable.
 *
 * Focus moves to the dialog on open, is trapped inside it, and Escape cancels.
 */
export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = "Confirm",
  destructive = true,
  busy = false,
  error = null,
  onConfirm,
  onCancel,
}) => {
  const panelRef = React.useRef<HTMLDivElement>(null);
  const confirmRef = React.useRef<HTMLButtonElement>(null);

  // Move focus into the dialog, and restore it to the trigger on close.
  React.useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    confirmRef.current?.focus();
    return () => previous?.focus?.();
  }, [open]);

  React.useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onCancel();
        return;
      }
      if (e.key !== "Tab") return;
      // Trap Tab within the dialog.
      const focusable = panelRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
      );
      if (!focusable || focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-surface-app/80 p-4"
      onMouseDown={(e) => {
        // Dismiss only on a click that starts on the backdrop itself.
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        ref={panelRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-title"
        aria-describedby="confirm-message"
        className="w-full max-w-sm rounded-md border border-line bg-surface-panel"
      >
        <h2
          id="confirm-title"
          className="border-b border-line px-3 py-2 text-[13px] font-semibold text-ink"
        >
          {title}
        </h2>
        <div
          id="confirm-message"
          className="flex flex-col gap-2 px-3 py-3 text-[12px] text-ink-dim"
        >
          {message}
          {error && <ErrorBanner message={error} />}
        </div>
        <div className="flex justify-end gap-1.5 border-t border-line px-3 py-2">
          <Button onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
          <Button
            ref={confirmRef}
            variant={destructive ? "danger" : "primary"}
            loading={busy}
            onClick={onConfirm}
          >
            {confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
};
