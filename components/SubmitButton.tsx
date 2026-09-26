"use client";
/**
 * A submit button that knows when its form is being sent.
 *
 * useFormStatus() reads the state of the <form> it sits inside, so it must be
 * rendered *inside* that form. While the server action runs, the button is
 * disabled (no double-submits) and shows the pending label.
 */
import { useContext } from "react";
import { useFormStatus } from "react-dom";
import { FormBusyContext } from "./ActionForm";
import { buttonStyles, cx } from "./ui";

export function SubmitButton({
  children,
  pendingLabel = "Saving…",
  variant = "primary",
  className,
}: {
  children: React.ReactNode;
  pendingLabel?: string;
  variant?: keyof typeof buttonStyles;
  className?: string;
}) {
  const { pending: sending } = useFormStatus();
  const busy = useContext(FormBusyContext);
  const pending = sending || busy;
  return (
    <button type="submit" disabled={pending} aria-busy={pending} className={cx(buttonStyles[variant], className)}>
      {pending ? pendingLabel : children}
    </button>
  );
}
