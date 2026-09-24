"use client";
/**
 * Two-step login (ADR 0004):
 *   1. your email -> Supabase sends one email with a link AND a code;
 *   2. type the code here (works in the Home Screen app), or tap the link.
 *
 * Both steps use ActionForm, which keeps what you typed if something fails and
 * turns network trouble into a sentence.
 */
import { useState } from "react";
import { requestLoginCode, verifyLoginCode } from "@/lib/actions/auth";
import { ActionForm } from "@/components/ActionForm";
import { SubmitButton } from "@/components/SubmitButton";
import { Field, FormError, Input } from "@/components/ui";

export function LoginForm({ next, linkFailed }: { next?: string; linkFailed: boolean }) {
  // The address the code was sent to; null while on step 1.
  const [email, setEmail] = useState<string | null>(null);

  if (!email) {
    return (
      <ActionForm
        action={requestLoginCode}
        onSuccess={(data) => setEmail(data.email)}
        className="flex flex-col gap-5"
        actions={<SubmitButton pendingLabel="Sending…">Send me a login code</SubmitButton>}
      >
        {linkFailed ? (
          <FormError message="That login link didn't work here (links only work in the browser that asked for them). Use the code instead: enter your email to get a fresh one." />
        ) : null}
        <Field label="Email" htmlFor="email">
          <Input id="email" name="email" type="email" autoComplete="email" inputMode="email" required autoFocus placeholder="you@example.com" />
        </Field>
        <input type="hidden" name="next" value={next ?? ""} />
      </ActionForm>
    );
  }

  return (
    <ActionForm
      action={verifyLoginCode}
      className="flex flex-col gap-5"
      actions={
        <>
          <SubmitButton pendingLabel="Checking…">Log in</SubmitButton>
          <button type="button" onClick={() => setEmail(null)} className="min-h-12 text-[15px] text-ink-2 underline-offset-4 active:underline">
            Use a different email
          </button>
        </>
      }
    >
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
    </ActionForm>
  );
}
