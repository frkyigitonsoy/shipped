"use client";
/**
 * A <form> wired to a server action, with the error message and a success callback.
 *
 * useActionState(action, initial) returns [latest result, a dispatcher]. When
 * the result comes back ok we call onSuccess (e.g. to close a sheet); when it
 * comes back with a message we show it just above the buttons.
 *
 * Two deliberate details:
 *
 * 1. We submit through onSubmit, not only through <form action>. When React
 *    runs a form's action itself, it resets every field afterwards, even when
 *    the server said "no", so a refused save would wipe what you typed. Handling
 *    the submit ourselves (preventDefault + startTransition) skips that reset.
 *    We keep `action={formAction}` too: it lets the form work before the
 *    JavaScript has loaded, and keeps useFormStatus (the pending button) working.
 *
 * 2. We catch errors thrown on the way to the server (offline, or an app
 *    update that renamed the action) and turn them into a sentence, so the
 *    screen never crashes and your text stays in the fields. Next.js's own
 *    control-flow errors (redirect, notFound) are re-thrown so they still work.
 */
import { createContext, startTransition, useActionState, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { unstable_isUnrecognizedActionError, unstable_rethrow } from "next/navigation";
import type { FormState } from "@/lib/actions/result";
import { FormError } from "./ui";

type Action<T> = (prev: FormState<T>, form: FormData) => Promise<FormState<T>>;

/**
 * True while a submit is being checked by `beforeSubmit` or sent after it. The
 * form's own pending state (useFormStatus) doesn't cover that stretch, so
 * SubmitButton reads this too and stays disabled: no double saves.
 */
export const FormBusyContext = createContext(false);

/** Wrap a server action so network failures come back as a message instead of an exception. */
export function withNetworkErrors<T>(action: Action<T>): Action<T> {
  return async (prev, form) => {
    try {
      return await action(prev, form);
    } catch (err) {
      unstable_rethrow(err); // redirect() and notFound() must keep working
      return {
        ok: false,
        message: unstable_isUnrecognizedActionError(err)
          ? "Shipped was just updated. Copy your text, then reload the app."
          : "Couldn't reach Shipped. Check your connection and try again. Your text is still here.",
      };
    }
  };
}

export function ActionForm<T>({
  action,
  onSuccess,
  children,
  actions,
  className = "flex flex-col gap-4",
  resetOnSuccess = false,
  beforeSubmit,
}: {
  action: Action<T>;
  onSuccess?: (data: T) => void;
  /** The fields. */
  children: ReactNode;
  /** The buttons, shown after any error message. */
  actions: ReactNode;
  className?: string;
  resetOnSuccess?: boolean;
  /** Runs first; return false to hold the submit (e.g. to show advice). */
  beforeSubmit?: (form: HTMLFormElement) => Promise<boolean>;
}) {
  const [state, formAction] = useActionState(withNetworkErrors(action), null);
  const formRef = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const setBusyBoth = (value: boolean) => {
    busyRef.current = value;
    setBusy(value);
  };
  // A new result means the send finished.
  useEffect(() => {
    setBusyBoth(false);
  }, [state]);
  const onSuccessRef = useRef(onSuccess);
  useEffect(() => {
    onSuccessRef.current = onSuccess;
  });

  useEffect(() => {
    if (state?.ok) {
      if (resetOnSuccess) formRef.current?.reset();
      onSuccessRef.current?.(state.data);
    }
  }, [state, resetOnSuccess]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const element = event.currentTarget;
    // Include the button that was pressed, like a normal form submit would.
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    if (!beforeSubmit) {
      const form = new FormData(element, submitter);
      startTransition(() => formAction(form));
      return;
    }
    if (busyRef.current) return; // already checking or sending
    setBusyBoth(true);
    void beforeSubmit(element)
      .then((go) => {
        if (!go) return setBusyBoth(false);
        const form = new FormData(element, submitter);
        startTransition(() => formAction(form));
      })
      .catch(() => setBusyBoth(false));
  }

  return (
    <form ref={formRef} action={formAction} onSubmit={onSubmit} className={className} aria-busy={busy || undefined}>
      <FormBusyContext.Provider value={busy}>
        {children}
        <FormError message={state && !state.ok ? state.message : null} />
        {actions}
      </FormBusyContext.Provider>
    </form>
  );
}
