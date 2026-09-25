"use client";
/** Continue or kill, with a note (and a lesson when killing). */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { decideGate } from "@/lib/actions/items";
import { ActionForm } from "@/components/ActionForm";
import { SubmitButton } from "@/components/SubmitButton";
import { Field, Textarea, cx } from "@/components/ui";

export function GateForm({ itemId, returnTo = "/tracks" }: { itemId: string; returnTo?: string }) {
  const router = useRouter();
  const [decision, setDecision] = useState<"continue" | "kill" | null>(null);

  return (
    <ActionForm
      action={decideGate}
      onSuccess={() => router.push(returnTo)}
      actions={
        decision ? (
          <SubmitButton pendingLabel="Saving…" className="w-full">
            {decision === "continue" ? "Continue for another 6 weeks" : "Kill it and keep the lesson"}
          </SubmitButton>
        ) : null
      }
    >
      <input type="hidden" name="id" value={itemId} />
      <fieldset className="grid grid-cols-2 gap-2">
        <legend className="mb-2 text-[15px] font-medium">What does the evidence say?</legend>
        {(["continue", "kill"] as const).map((d) => (
          <label
            key={d}
            className={cx(
              "flex min-h-14 cursor-pointer items-center justify-center rounded-lg border text-[17px]",
              decision === d ? "border-ink-2 bg-paper-2 font-medium" : "border-rule text-ink-2",
            )}
          >
            <input type="radio" name="decision" value={d} checked={decision === d} onChange={() => setDecision(d)} className="sr-only" required />
            {d === "continue" ? "Continue" : "Kill"}
          </label>
        ))}
      </fieldset>
      {decision ? (
        <Field label="Note: what did you find out?" htmlFor="gate_note">
          <Textarea id="gate_note" name="gate_note" required rows={3} />
        </Field>
      ) : null}
      {decision === "kill" ? (
        <Field label="The lesson, in one sentence" htmlFor="lesson" hint="Killing a bet on time is the system working, not failing.">
          <Textarea id="lesson" name="lesson" required rows={2} />
        </Field>
      ) : null}
    </ActionForm>
  );
}
