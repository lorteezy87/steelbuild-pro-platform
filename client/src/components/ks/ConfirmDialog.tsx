import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import type { ReactNode } from "react";

/**
 * A controlled confirm for actions that save before closing: the dialog stays open while
 * `busy`, shows the server's refusal in `error`, and closes only when the caller clears `open`.
 */
export function ConfirmDialog({
  open,
  onClose,
  title,
  description,
  children,
  error,
  busy = false,
  destructive = false,
  confirmLabel,
  busyLabel,
  onConfirm,
}: {
  open: boolean;
  /** Cancel, Escape or a click outside; ignored while busy. */
  onClose: () => void;
  title: ReactNode;
  description: ReactNode;
  children?: ReactNode;
  error?: string | null;
  busy?: boolean;
  destructive?: boolean;
  confirmLabel: string;
  busyLabel?: string;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={open} onOpenChange={o => !o && !busy && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children}
        {error && (
          <p role="alert" className="text-xs text-[var(--ks-red-strong)]">
            {error}
          </p>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel>
          <Button
            variant={destructive ? "destructive" : "default"}
            disabled={busy}
            onClick={onConfirm}
          >
            {busy && busyLabel ? busyLabel : confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
