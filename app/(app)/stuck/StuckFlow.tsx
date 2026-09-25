"use client";
/**
 * The freeze protocol, one step per screen (spec §9.4):
 *   1. What's going on?          (name the feeling)
 *   2. Your forgiveness line     (large type; read it, breathe)
 *   3. The 10-minute version     (shrink the step)
 *   4. 10:00 countdown           (the phone buzzes at the end, even if closed)
 *   5. Log it, or another 10.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { anotherTen, finishStuck, startStuck } from "@/lib/actions/stuck";
import { ActionForm } from "@/components/ActionForm";
import { callAction } from "@/components/callAction";
import { Countdown } from "@/components/Countdown";
import { SubmitButton } from "@/components/SubmitButton";
import { Button, FormError, Textarea } from "@/components/ui";

const FEELINGS = [
  { value: "overwhelm", label: "Overwhelm", hint: "Too much, no clear start." },
  { value: "fear", label: "Fear it won't be good enough", hint: "So it's safer not to start." },
  { value: "no_conviction", label: "No conviction", hint: "Not sure it's worth doing." },
  { value: "other", label: "Something else", hint: "It doesn't need a name." },
] as const;

type Active = { id: string; startedAt: string; tinyStep: string };

export function StuckFlow({ forgiveness, active }: { forgiveness: string; active: Active | null }) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [feeling, setFeeling] = useState<string | null>(null);
  const [session, setSession] = useState<Active | null>(active);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  // --- Steps 4-5: the timer ---------------------------------------------------
  if (session) {
    const logIt = () =>
      startTransition(async () => {
        const result = await callAction(() => finishStuck(session.id, true));
        if (!result.ok) return setError(result.message);
        router.push(`/log?moved=${encodeURIComponent(session.tinyStep)}`);
      });
    const again = () =>
      startTransition(async () => {
        setError(null);
        const result = await callAction(() => anotherTen(session.id));
        if (!result.ok) return setError(result.message);
        setFinished(false);
        setSession({ ...session, startedAt: result.data.startedAt });
      });
    const stop = () =>
      startTransition(async () => {
        const result = await callAction(() => finishStuck(session.id, false));
        if (!result.ok) return setError(result.message);
        router.push("/");
      });
    // Stuck on something new: close this session and begin again at step 1.
    const startOver = () =>
      startTransition(async () => {
        const result = await callAction(() => finishStuck(session.id, finished));
        if (!result.ok) return setError(result.message);
        setSession(null);
        setFinished(false);
        setFeeling(null);
        setStep(1);
      });

    return (
      <div className="flex flex-col gap-8 pt-6">
        <p className="text-center text-lg leading-snug text-ink-2">{session.tinyStep}</p>
        <Countdown key={session.startedAt} startedAt={session.startedAt} onFinished={() => setFinished(true)} />
        {finished ? (
          <div className="flex flex-col gap-3">
            <p className="text-center text-ink-2">Ten minutes done. What now?</p>
            <div className="grid grid-cols-2 gap-2">
              <Button onClick={logIt} disabled={pending}>Log it</Button>
              <Button variant="secondary" onClick={again} disabled={pending}>Another 10</Button>
            </div>
          </div>
        ) : (
          <p className="text-center text-sm text-ink-3">Only this. Your phone will buzz when the ten minutes are up.</p>
        )}
        <FormError message={error} />
        <div className="flex justify-center gap-2">
          <Button variant="quiet" onClick={stop} disabled={pending} className="text-sm">
            Stop for now
          </Button>
          <Button variant="quiet" onClick={startOver} disabled={pending} className="text-sm">
            Stuck on something else
          </Button>
        </div>
      </div>
    );
  }

  // --- Step 1: name the feeling ----------------------------------------------
  if (step === 1) {
    return (
      <div className="flex flex-col gap-3">
        <h2 className="font-serif text-2xl">What&apos;s going on?</h2>
        {FEELINGS.map((f) => (
          <button
            key={f.value}
            type="button"
            onClick={() => {
              setFeeling(f.value);
              setStep(2);
            }}
            className="flex min-h-16 flex-col items-start justify-center rounded-lg border border-rule px-4 py-3 text-left active:bg-paper-2"
          >
            <span className="font-medium">{f.label}</span>
            <span className="text-sm text-ink-2">{f.hint}</span>
          </button>
        ))}
      </div>
    );
  }

  // --- Step 2: the forgiveness line ------------------------------------------
  if (step === 2) {
    return (
      <div className="flex min-h-[55dvh] flex-col justify-between gap-10 pt-4">
        <blockquote className="font-serif text-[30px] leading-snug tracking-[-0.01em]">{forgiveness}</blockquote>
        <Button onClick={() => setStep(3)} className="w-full">
          OK
        </Button>
      </div>
    );
  }

  // --- Step 3: shrink the step, then start ----------------------------------
  return (
    <ActionForm
      action={startStuck}
      onSuccess={(started) => setSession(started)}
      actions={<SubmitButton pendingLabel="Starting…" className="w-full">Start 10 minutes</SubmitButton>}
    >
      <input type="hidden" name="feeling" value={feeling ?? "other"} />
      <label htmlFor="tiny_step" className="font-serif text-2xl leading-snug">
        What&apos;s the 10-minute version of the step?
      </label>
      <Textarea
        id="tiny_step"
        name="tiny_step"
        required
        rows={3}
        autoFocus
        placeholder="Open the doc and write one bad sentence."
        className="text-lg"
      />
      <p className="text-sm text-ink-3">Small enough that starting feels almost silly.</p>
    </ActionForm>
  );
}
