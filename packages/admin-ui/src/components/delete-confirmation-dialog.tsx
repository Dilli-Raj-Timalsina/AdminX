import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useRef, useState } from "react";

type DeleteConfirmationDialogProps = {
  isOpen: boolean;
  onClose: () => void;
  /** Deletes the item. Resolve to `false` when it failed: the dialog then stays open, so the user can try again. */
  onConfirm: () => Promise<boolean>;
  title?: string;
  description?: string;
};

export default function DeleteConfirmationDialog({
  isOpen,
  onClose,
  onConfirm,
  title = "Are you absolutely sure?",
  description = "This action cannot be undone. This will permanently delete this item and remove it from our servers.",
}: DeleteConfirmationDialogProps) {
  const [deleting, setDeleting] = useState(false);
  // State changes only show on the next render, so a ref also stops a second click that arrives before it.
  const inFlight = useRef(false);

  const confirm = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setDeleting(true);
    try {
      if (await onConfirm()) onClose();
    } finally {
      inFlight.current = false;
      setDeleting(false);
    }
  };

  return (
    // While the request runs, Escape and clicks outside don't close the dialog: its result is still to come.
    <AlertDialog open={isOpen} onOpenChange={(open) => !open && !deleting && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={deleting}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            onClick={(event) => {
              // The action closes the dialog by default; close it only once the item is deleted.
              event.preventDefault();
              void confirm();
            }}
            disabled={deleting}
            aria-busy={deleting}
            className="bg-red-600 hover:bg-red-700 dark:text-white"
          >
            {deleting ? "Deleting…" : "Delete"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
