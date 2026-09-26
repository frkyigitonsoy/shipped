"use client";
/**
 * AI help on an item page (v2 §7.2–7.3). Both only suggest: the split becomes
 * steps when you tap Save (after editing, deleting or reordering), and the
 * "how to proceed" draft becomes a step or a plan only if you tap one.
 */
import { useState, useTransition } from "react";
import { dismissDraft, proceedItem, saveSplit, splitItem, type ProceedDraft } from "@/lib/actions/coach";
import { addStep } from "@/lib/actions/steps";
import type { LocalDate } from "@/lib/time";
import { ActionForm } from "./ActionForm";
import { callAction } from "./callAction";
import { AddPlanButton, type PlanDefaults } from "./PlanControls";
import { SubmitButton } from "./SubmitButton";
import { Button, Input } from "./ui";

/** A step is at most 160 characters; cut a long "next move" at a word boundary. */
function asStep(text: string): string {
  const t = text.trim().replace(/[.!]+$/, "");
  if (t.length <= 160) return t;
  return `${t.slice(0, 157).replace(/\s+\S*$/, "")}…`;
}

export function SplitItem({ itemId }: { itemId: string }) {
  const [steps, setSteps] = useState<string[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const ask = () =>
    startTransition(async () => {
      setNote(null);
      const r = await callAction(() => splitItem(itemId));
      if (!r.ok) return setNote(r.message);
      if ("fallback" in r.data) return setNote(r.data.fallback);
      setSteps(r.data.steps);
    });

  if (!steps) {
    return (
      <div className="flex flex-col gap-2">
        <Button variant="secondary" className="min-h-10 px-4 text-sm" onClick={ask} disabled={pending}>
          {pending ? "Splitting…" : "Help me split this"}
        </Button>
        {note ? <p className="text-sm text-ink-2">{note}</p> : null}
      </div>
    );
  }

  const move = (i: number, d: -1 | 1) =>
    setSteps((s) => {
      if (!s) return s;
      const j = i + d;
      if (j < 0 || j >= s.length) return s;
      const copy = [...s];
      [copy[i], copy[j]] = [copy[j]!, copy[i]!];
      return copy;
    });

  return (
    <ActionForm
      action={saveSplit}
      onSuccess={() => setSteps(null)}
      actions={
        <div className="grid grid-cols-2 gap-2">
          <SubmitButton>Save steps</SubmitButton>
          <Button variant="secondary" onClick={() => setSteps(null)}>
            Cancel
          </Button>
        </div>
      }
    >
      <input type="hidden" name="item_id" value={itemId} />
      <p className="text-sm text-ink-2">Suggested steps. Edit, remove or reorder, then save.</p>
      <ol className="flex flex-col gap-2">
        {steps.map((s, i) => (
          <li key={i} className="flex items-center gap-1">
            <Input
              name="step"
              aria-label={`Step ${i + 1}`}
              value={s}
              maxLength={160}
              onChange={(e) => setSteps((all) => all!.map((x, k) => (k === i ? e.target.value : x)))}
            />
            <button type="button" aria-label="Move up" onClick={() => move(i, -1)} disabled={i === 0} className="min-h-11 min-w-9 text-ink-2 disabled:opacity-25">
              ↑
            </button>
            <button type="button" aria-label="Move down" onClick={() => move(i, 1)} disabled={i === steps.length - 1} className="min-h-11 min-w-9 text-ink-2 disabled:opacity-25">
              ↓
            </button>
            <button type="button" aria-label="Remove" onClick={() => setSteps((all) => all!.filter((_, k) => k !== i))} className="min-h-11 min-w-9 text-ink-3">
              ✕
            </button>
          </li>
        ))}
      </ol>
    </ActionForm>
  );
}

export function ProceedPanel({
  itemId,
  initial,
  planDefaults,
  today,
}: {
  itemId: string;
  initial: ProceedDraft | null;
  planDefaults: Pick<PlanDefaults, "date" | "time">;
  today: LocalDate;
}) {
  const [draft, setDraft] = useState<ProceedDraft | null>(initial);
  const [note, setNote] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const ask = () =>
    startTransition(async () => {
      setNote(null);
      const r = await callAction(() => proceedItem(itemId));
      if (!r.ok) return setNote(r.message);
      if ("fallback" in r.data) return setNote(r.data.fallback);
      setDraft(r.data.draft);
    });

  if (!draft) {
    return (
      <div className="flex flex-col gap-2">
        <Button variant="secondary" className="min-h-10 px-4 text-sm" onClick={ask} disabled={pending}>
          {pending ? "Thinking it through…" : "How should I proceed?"}
        </Button>
        {note ? <p className="text-sm text-ink-2">{note}</p> : null}
      </div>
    );
  }

  return (
    <section className="flex flex-col gap-3 rounded-lg border border-rule px-4 py-4">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-ink-3">Next move</p>
        <p className="text-[17px] leading-snug">{draft.next_move}</p>
      </div>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-ink-3">Cheapest test</p>
        <p className="leading-snug">{draft.cheapest_test}</p>
      </div>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-ink-3">Ask yourself</p>
        <p className="leading-snug">{draft.question}</p>
      </div>
      <p className="text-sm text-ink-2">{draft.why}</p>
      <div className="flex flex-wrap items-center gap-x-1 gap-y-2">
        <ActionForm action={addStep} onSuccess={() => setNote("Added as a step.")} className="contents" actions={<SubmitButton variant="secondary" className="min-h-10 px-4 text-sm">Add next move as step</SubmitButton>}>
          <input type="hidden" name="item_id" value={itemId} />
          <input type="hidden" name="text" value={asStep(draft.next_move)} />
        </ActionForm>
        <AddPlanButton defaults={{ ...planDefaults, action: draft.next_move, item_id: itemId }} items={[]} today={today} label="Make it a plan" className="min-h-10 px-3 text-sm" />
        <ActionForm action={dismissDraft} onSuccess={() => setDraft(null)} className="contents" actions={<SubmitButton variant="quiet" className="min-h-10 text-sm" pendingLabel="…">Dismiss</SubmitButton>}>
          <input type="hidden" name="id" value={draft.id} />
        </ActionForm>
      </div>
      {note ? <p className="text-sm text-calm">{note}</p> : null}
    </section>
  );
}
