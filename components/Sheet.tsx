"use client";
/**
 * A bottom sheet: the panel that slides up on a phone for a focused task
 * (park this, retire that). Built on the browser's native <dialog> element,
 * which already handles the hard parts: focus stays inside while it's open,
 * Escape closes it, and the page behind can't be clicked.
 */
import { useEffect, useId, useRef, type ReactNode } from "react";

export function Sheet({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  // A unique id per sheet, so each dialog is announced by its own title.
  const titleId = useId();

  // React describes *whether* it's open; the dialog element needs to be told.
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      dialog.showModal();
      // showModal() focuses the first focusable element (the close button).
      // Move focus to the field marked data-autofocus, so you can type at once.
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby={titleId}
      className="mx-auto mb-0 mt-auto max-h-[88dvh] w-full max-w-xl overflow-y-auto rounded-t-2xl border border-rule bg-paper p-0 text-ink backdrop:bg-black/40 sm:mb-auto sm:rounded-2xl"
    >
      <div className="px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5">
        <div className="mb-4 flex items-start justify-between gap-4">
          <h2 id={titleId} className="font-serif text-2xl leading-snug">
            {title}
          </h2>
          <button type="button" onClick={onClose} className="-mr-2 min-h-11 min-w-11 text-ink-2" aria-label="Close">
            ✕
          </button>
        </div>
        {/* Only render the content while open, so each opening starts with a fresh form. */}
        {open ? children : null}
      </div>
    </dialog>
  );
}
