"use client";
/**
 * The freeze protocol with the stuck coach (v2 §7.1), one step per screen:
 *   1. What's going on?          (name the feeling)
 *   2. Which item?               (a live item, or "something else"; a few words, optional)
 *   3. Your forgiveness line     (large type; read it, breathe)
 *   4. Three 10-minute options   (from the coach), or write your own
 *   5. 10:00 countdown           (the phone buzzes at the end, even if closed)
 *   6. Log it, or another 10.
 *
 * The coach is asked as soon as step 2 is done, so it's usually ready by the
 * time you've read your line. If it isn't available, step 4 is v1's "write the
 * 10-minute version". If your words sound like more than work friction, step 4
 * is a short, warm note instead of options.
 */
import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { coachStuck, type CoachResult } from "@/lib/actions/coach";
import { anotherTen, finishStuck, startStuck } from "@/lib/actions/stuck";
import { DISTRESS_MESSAGE } from "@/lib/coach/distress";
import { ActionForm } from "@/components/ActionForm";
import { callAction } from "@/components/callAction";
import { Countdown } from "@/components/Countdown";
import { SubmitButton } from "@/components/SubmitButton";
import { Button, FormError, Input, Textarea, buttonStyles, cx } from "@/components/ui";

const FEELINGS = [
  { value: "overwhelm", label: "Overwhelm", hint: "Too much, no clear start." },
  { value: "fear", label: "Fear it won't be good enough", hint: "So it's safer not to start." },
  { value: "no_conviction", label: "No conviction", hint: "Not sure it's worth doing." },
  { value: "other", label: "Something else", hint: "It doesn't need a name." },
] as const;

type Feeling = (typeof FEELINGS)[number]["value"];
type Active = { id: string; startedAt: string; tinyStep: string };
type Item = { id: string; title: string; track: string };

export function StuckFlow({ forgiveness, active, items }: { forgiveness: string; active: Active | null; items: Item[] }) {
  const router = useRouter();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [feeling, setFeeling] = useState<Feeling | null>(null);
  const [itemId, setItemId] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [note, setNote] = useState("");
  const [coach, setCoach] = useState<CoachResult | null>(null);
  const [writeOwn, setWriteOwn] = useState(false);
  const coachRequest = useRef(0);
  const [session, setSession] = useState<Active | null>(active);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const askCoach = (f: Feeling, item: string | null, otherText: string, noteText: string) => {
    const ticket = ++coachRequest.current;
    setCoach(null);
    void callAction(() => coachStuck({ feeling: f, item_id: item, other: otherText || null, note: noteText || null })).then((r) => {
      if (ticket !== coachRequest.current) return; // an older request
      setCoach(r.ok ? r.data : { kind: "fallback" });
    });
  };

  const restart = () => {
    setSession(null);
    setFinished(false);
    setFeeling(null);
    setItemId(null);
    setOther("");
    setNote("");
    setCoach(null);
    setWriteOwn(false);
    setStep(1);
  };

  // --- Timer: 10:00, then Log it / Another 10 ---------------------------------
  if (session) {
    const logIt = () =>
      startTransition(async () => {
        const result = await callAction(() => finishStuck(session.id, true));
        if (!result.ok) return setError(result.message);
        router.push(`/log?moved=${encodeURIComponent(session.tinyStep)}${itemId ? `&item=${itemId}` : ""}`);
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
    const startOver = () =>
      startTransition(async () => {
        const result = await callAction(() => finishStuck(session.id, finished));
        if (!result.ok) return setError(result.message);
        restart();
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

  // --- 1. Name the feeling ------------------------------------------------------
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

  // --- 2. Which item? -------------------------------------------------------------
  if (step === 2) {
    const next = () => {
      askCoach(feeling ?? "other", itemId, itemId ? "" : other, note);
      setStep(3);
    };
    return (
      <div className="flex flex-col gap-3">
        <h2 className="font-serif text-2xl">Stuck on which one?</h2>
        {items.map((i) => (
          <button
            key={i.id}
            type="button"
            onClick={() => setItemId(i.id)}
            aria-pressed={itemId === i.id}
            className={cx(
              "flex min-h-14 flex-col items-start justify-center rounded-lg border px-4 py-3 text-left",
              itemId === i.id ? "border-ink-2 bg-paper-2" : "border-rule",
            )}
          >
            <span className="font-medium">{i.title}</span>
            <span className="text-sm text-ink-3">{i.track}</span>
          </button>
        ))}
        <button
          type="button"
          onClick={() => setItemId(null)}
          aria-pressed={itemId === null}
          className={cx("flex min-h-14 items-center rounded-lg border px-4 py-3 text-left", itemId === null ? "border-ink-2 bg-paper-2" : "border-rule")}
        >
          <span className="font-medium">Something else</span>
        </button>
        {itemId === null ? (
          <Input aria-label="What is it?" placeholder="What is it?" value={other} onChange={(e) => setOther(e.target.value)} maxLength={300} />
        ) : null}
        <label htmlFor="stuck-note" className="pt-2 text-sm font-medium text-ink-2">
          In a few words (optional)
        </label>
        <Textarea id="stuck-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="What makes it hard right now?" />
        <Button onClick={next} className="mt-2 w-full">
          Next
        </Button>
      </div>
    );
  }

  // --- 3. The forgiveness line (unchanged from v1) -------------------------------
  if (step === 3) {
    return (
      <div className="flex min-h-[55dvh] flex-col justify-between gap-10 pt-4">
        <blockquote className="font-serif text-[30px] leading-snug tracking-[-0.01em]">{forgiveness}</blockquote>
        <Button onClick={() => setStep(4)} className="w-full">
          OK
        </Button>
      </div>
    );
  }

  // --- 4. Distress: no options, a warm note -------------------------------------
  if (coach?.kind === "distress") {
    return (
      <div className="flex flex-col gap-5 pt-4">
        <h2 className="font-serif text-2xl leading-snug">{DISTRESS_MESSAGE.title}</h2>
        <p className="text-[17px] leading-relaxed">{DISTRESS_MESSAGE.body}</p>
        <p className="text-[17px] font-medium leading-relaxed">{DISTRESS_MESSAGE.danger}</p>
        <a href="tel:112" className={cx(buttonStyles.secondary, "w-full")}>
          Call 112
        </a>
        <Button variant="quiet" onClick={() => router.push("/")}>
          Back to Today
        </Button>
      </div>
    );
  }

  const common = (
    <>
      <input type="hidden" name="feeling" value={feeling ?? "other"} />
      {itemId ? <input type="hidden" name="item_id" value={itemId} /> : null}
      {coach?.kind === "coach" ? (
        <>
          <input type="hidden" name="ai_message" value={coach.message} />
          <input type="hidden" name="ai_options" value={JSON.stringify(coach.options)} />
        </>
      ) : null}
    </>
  );

  // --- 4. The coach's three options ----------------------------------------------
  if (!writeOwn && coach === null) {
    return (
      <div className="flex flex-col items-center gap-4 py-12">
        <p className="text-center text-ink-2">Finding a way in…</p>
        <Button variant="quiet" onClick={() => setWriteOwn(true)}>
          Write my own
        </Button>
      </div>
    );
  }
  if (!writeOwn && coach?.kind === "coach") {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-[17px] leading-relaxed">{coach.message}</p>
        <p className="text-sm font-medium text-ink-2">Pick one for the next 10 minutes:</p>
        {coach.options.map((option, index) => (
          <ActionForm
            key={index}
            action={startStuck}
            onSuccess={(started) => setSession(started)}
            className="contents"
            actions={
              <SubmitButton variant="secondary" pendingLabel="Starting…" className="h-auto min-h-14 justify-start px-4 py-3 text-left">
                {option}
              </SubmitButton>
            }
          >
            {common}
            <input type="hidden" name="tiny_step" value={option} />
            <input type="hidden" name="chosen_option" value={index} />
          </ActionForm>
        ))}
        <Button variant="quiet" onClick={() => setWriteOwn(true)}>
          Write my own
        </Button>
      </div>
    );
  }

  // --- 4 (v1). Shrink the step yourself, then start -------------------------------
  return (
    <ActionForm
      action={startStuck}
      onSuccess={(started) => setSession(started)}
      actions={<SubmitButton pendingLabel="Starting…" className="w-full">Start 10 minutes</SubmitButton>}
    >
      {common}
      <label htmlFor="tiny_step" className="font-serif text-2xl leading-snug">
        What&apos;s the 10-minute version of the step?
      </label>
      <Textarea id="tiny_step" name="tiny_step" required rows={3} autoFocus placeholder="Open the doc and write one bad sentence." className="text-lg" />
      <p className="text-sm text-ink-3">Small enough that starting feels almost silly.</p>
    </ActionForm>
  );
}
