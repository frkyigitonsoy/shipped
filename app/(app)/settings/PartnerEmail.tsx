"use client";
/** Settings -> Weekly partner email: two test buttons and their results. */
import { useState, useTransition } from "react";
import { sendPartnerEmailTest } from "@/lib/actions/email";
import { callAction } from "@/components/callAction";
import { Button, FormError } from "@/components/ui";

export function PartnerEmailTests({ partnerEmail }: { partnerEmail: string | null }) {
  const [pending, startTransition] = useTransition();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = (to: "me" | "partner") =>
    startTransition(async () => {
      setMessage(null);
      setError(null);
      const result = await callAction(() => sendPartnerEmailTest(to));
      if (result.ok) setMessage(`Sent to ${result.data.sentTo}. It should arrive within a minute.`);
      else setError(result.message);
    });

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={() => send("me")} disabled={pending}>
          Preview to me
        </Button>
        <Button variant="secondary" onClick={() => send("partner")} disabled={pending || !partnerEmail}>
          Test to partner
        </Button>
      </div>
      {pending ? <p className="text-sm text-ink-3">Sending…</p> : null}
      {message ? <p role="status" className="text-sm text-calm">{message}</p> : null}
      <FormError message={error} />
    </div>
  );
}
