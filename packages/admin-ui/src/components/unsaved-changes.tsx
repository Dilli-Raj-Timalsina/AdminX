import { type FocusEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";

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
import { type Leave, guardPage } from "@/lib/leave-guard";

/**
 * Asks before the changes in a form are thrown away, when the page is left or when `ask` is called. `onDiscard` removes
 * the form, or starts it over. Give `setIsDirty` to the form's `onDirtyChange`, and put the form into `guarded()`.
 */
export function useUnsavedChanges(onDiscard: () => void) {
  const [isDirty, setIsDirty] = useState(false);
  /** What goes on when the person discards the changes. Null while there's no question. */
  const [leave, setLeave] = useState<Leave | null>(null);
  const release = useRef<Leave>(() => {});
  const lastField = useRef<HTMLElement | null>(null);

  const ask = useCallback((next: Leave = () => {}) => setLeave(() => next), []);

  useEffect(() => {
    if (!isDirty) return;
    release.current = guardPage(ask);
    return () => release.current();
  }, [isDirty, ask]);

  /** Call this once the changes are saved, before leaving the page: a new render would be too late for that. */
  const forget = useCallback(() => {
    release.current();
    setLeave(null);
  }, []);

  const discard = () => {
    release.current();
    onDiscard();
    leave?.();
  };

  const rememberField = ({ currentTarget, target }: FocusEvent<HTMLElement>) => {
    // The options of a select are elsewhere in the document, and gone once it's closed.
    if (currentTarget.contains(target)) lastField.current = target;
  };

  const guarded = (form: ReactNode) => (
    <div onFocus={rememberField}>
      {form}
      <AlertDialog open={leave !== null} onOpenChange={(open) => !open && setLeave(null)}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            lastField.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Discard your changes?</AlertDialogTitle>
            <AlertDialogDescription>What you entered here hasn't been saved.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction onClick={discard} className="bg-red-600 hover:bg-red-700 dark:text-white">
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );

  return { isDirty, setIsDirty, ask, forget, guarded };
}
