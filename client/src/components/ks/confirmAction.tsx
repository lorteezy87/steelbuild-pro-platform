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
import { useEffect, useState } from "react";

/**
 * Ask before doing something that loses work or removes a record, from anywhere, with one call:
 *
 *   if (!(await confirmAction({ title: "Delete Lift 3?", confirmLabel: "Delete lift" }))) return;
 *
 * It replaces the browser's own confirm box. The title names what is affected, the button says what
 * will happen, Cancel has the focus, and Escape or a click outside answers no.
 */
export type ConfirmRequest = {
  /** Names the thing: "Delete Lift 3?", not "Are you sure?". */
  title: string;
  /** What is lost or changed, in a sentence. */
  body?: string;
  /** The action, verb first: "Delete lift", "Discard changes". */
  confirmLabel: string;
  cancelLabel?: string;
  /** False for a choice that loses nothing. Defaults to true. */
  destructive?: boolean;
};

type Pending = ConfirmRequest & { answer: (yes: boolean) => void };
let show: ((pending: Pending) => void) | null = null;

export function confirmAction(request: ConfirmRequest): Promise<boolean> {
  return new Promise(resolve => {
    // No host on screen (a test, or the app has not mounted): never destroy anything unasked.
    if (!show) return resolve(false);
    show({ ...request, answer: resolve });
  });
}

/** Mounted once, at the root of the app. */
export function ConfirmHost() {
  const [pending, setPending] = useState<Pending | null>(null);
  useEffect(() => {
    show = next =>
      setPending(current => {
        // A second question while one is open answers the first with no.
        current?.answer(false);
        return next;
      });
    return () => {
      show = null;
    };
  }, []);
  const answer = (yes: boolean) => {
    pending?.answer(yes);
    setPending(null);
  };
  return (
    <AlertDialog open={!!pending} onOpenChange={open => !open && answer(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{pending?.title}</AlertDialogTitle>
          <AlertDialogDescription
            className={pending?.body ? undefined : "sr-only"}
          >
            {pending?.body ?? pending?.title}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel autoFocus>
            {pending?.cancelLabel ?? "Cancel"}
          </AlertDialogCancel>
          <Button
            variant={pending?.destructive === false ? "default" : "destructive"}
            onClick={() => answer(true)}
          >
            {pending?.confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
