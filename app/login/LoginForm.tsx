"use client";
/**
 * Two-step login (ADR 0004):
 *   1. your email -> Supabase sends one email with a link AND a code;
 *   2. type the code here (works in the Home Screen app), or tap the link.
 *
 * useActionState connects a form to a server action: it calls the action on
 * submit and gives back the action's latest result (`state`), which we use to
 * decide which step to show and which message to display.
 */
import { useActionState, useState } from "react";
import { requestLoginCode, verifyLoginCode } from "@/lib/actions/auth";
import { Field, FormError, Input } from "@/components/ui";
import { SubmitButton } from "@/components/SubmitButton";

export function LoginForm({ next, linkFailed }: { next?: string; linkFailed: boolean }) {
  const [sent, sendAction] = useActionState(requestLoginCode, null);
  const [verified, verifyAction] = useActionState(verifyLoginCode, null);
  // Lets "use a different email" go back to step 1 even after a successful send.
  const [editing, setEditing] = useState(false);

  const email = sent?.ok && !editing ? sent.data.email : null;

  if (!email) {
    return (
      <form action={(fd) => { setEditing(false); sendAction(fd); }} className="flex flex-col gap-5">
        {linkFailed ? (
          <FormError message="That login link didn't work here (links only work in the browser that asked for them). Use the code instead: enter your email to get a fresh one." />
        ) : null}
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" inputMode="email" required autoFocus placeholder="you@example.com" />
        </Field>
        <input type="hidden" name="next" value={next ?? ""} />
        <FormError message={sent && !sent.ok ? sent.message : null} />
        <SubmitButton pendingLabel="Sending…">Send me a login code</SubmitButton>
      </form>
    );
  }

  return (
    <form action={verifyAction} className="flex flex-col gap-5">
      <p className="text-[15px] leading-relaxed text-ink-2">
        We sent an email to <span className="font-medium text-ink">{email}</span>. Type the code from it here. On a
        computer you can also just tap the link.
      </p>
      <Field label="Code from the email" htmlFor="token">
        <Input
          id="token"
          name="token"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]*"
          required
          autoFocus
          className="tabular text-xl tracking-[0.3em]"
          placeholder="••••••"
        />
      </Field>
      <input type="hidden" name="email" value={email} />
      <input type="hidden" name="next" value={next ?? ""} />
      <FormError message={verified && !verified.ok ? verified.message : null} />
      <SubmitButton pendingLabel="Checking…">Log in</SubmitButton>
      <button type="button" onClick={() => setEditing(true)} className="min-h-12 text-[15px] text-ink-2 underline-offset-4 active:underline">
        Use a different email
      </button>
    </form>
  );
}
