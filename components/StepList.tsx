"use client";
/**
 * The steps of one item (v2 §4.2): an ordered list with add, edit, reorder
 * (up/down) and mark done. "Make it a plan" opens the if-then form prefilled
 * and linked to the step; marking a step done offers "Log it?", which prefills
 * the log's "moved forward" line.
 */
import { useState, useTransition } from "react";
import Link from "next/link";
import { addStep, editStep, markStepDone, moveStep, reopenStep } from "@/lib/actions/steps";
import type { LocalDate } from "@/lib/time";
import { ActionForm } from "./ActionForm";
import { callAction } from "./callAction";
import { AddPlanButton, type PlanDefaults } from "./PlanControls";
import { Sheet } from "./Sheet";
import { SubmitButton } from "./SubmitButton";
import { Button, Field, FormError, Input, buttonStyles, cx } from "./ui";

export type StepView = { id: string; text: string; done_at: string | null; source: string };

export function StepList({
  itemId,
  steps,
  planDefaults,
  today,
}: {
  itemId: string;
  steps: StepView[];
  planDefaults: Pick<PlanDefaults, "date" | "time">;
  today: LocalDate;
}) {
  const [justDone, setJustDone] = useState<{ text: string; itemId: string } | null>(null);
  const open = steps.filter((s) => !s.done_at);
  const done = steps.filter((s) => s.done_at);

  return (
    <div className="flex flex-col gap-4">
      {justDone ? (
        <div className="flex items-center justify-between gap-3 rounded-lg border border-rule bg-paper-2 px-4 py-3">
          <span className="text-[15px]">Step done. Log it?</span>
          <span className="flex shrink-0 items-center gap-1">
            <Link
              href={`/log?moved=${encodeURIComponent(justDone.text)}&item=${justDone.itemId}`}
              className={cx(buttonStyles.secondary, "min-h-10 px-4 text-sm")}
            >
              Log it
            </Link>
            <Button variant="quiet" className="min-h-10 text-sm" onClick={() => setJustDone(null)}>
              Not now
            </Button>
          </span>
        </div>
      ) : null}

      {open.length === 0 ? (
        <p className="text-ink-2">No open steps. What&apos;s the next concrete move?</p>
      ) : (
        <ol className="flex flex-col divide-y divide-rule border-y border-rule">
          {open.map((step, index) => (
            <li key={step.id} className="flex flex-col gap-2 py-3">
              <p className="text-[17px] leading-snug">
                {index === 0 ? <span className="mr-2 text-sm text-accent">Next</span> : null}
                {step.text}
                {step.source === "ai" ? <span className="ml-2 text-xs text-ink-3">suggested</span> : null}
              </p>
              <StepActions step={step} first={index === 0} last={index === open.length - 1} onDone={setJustDone} planDefaults={planDefaults} today={today} />
            </li>
          ))}
        </ol>
      )}

      <ActionForm action={addStep} resetOnSuccess className="flex items-end gap-2" actions={<SubmitButton variant="secondary" className="shrink-0">Add</SubmitButton>}>
        <input type="hidden" name="item_id" value={itemId} />
        <div className="flex-1">
          <label htmlFor="new-step" className="sr-only">
            New step
          </label>
          <Input id="new-step" name="text" required minLength={3} maxLength={160} placeholder="Add a step, verb first" />
        </div>
      </ActionForm>

      {done.length > 0 ? (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between text-ink-2">
            Done steps <span className="tabular text-ink-3">{done.length}</span>
          </summary>
          <ul className="flex flex-col gap-2 pt-1">
            {done.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-3">
                <span className="text-ink-2 line-through decoration-ink-3">{s.text}</span>
                <ActionForm action={reopenStep} className="contents" actions={<SubmitButton variant="quiet" className="min-h-10 text-sm" pendingLabel="…">Undo</SubmitButton>}>
                  <input type="hidden" name="id" value={s.id} />
                </ActionForm>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function StepActions({
  step,
  first,
  last,
  onDone,
  planDefaults,
  today,
}: {
  step: StepView;
  first: boolean;
  last: boolean;
  onDone: (d: { text: string; itemId: string }) => void;
  planDefaults: Pick<PlanDefaults, "date" | "time">;
  today: LocalDate;
}) {
  const [editing, setEditing] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Called as a plain function, not a form: the step leaves this list when it's
  // done, so the answer must go to StepList (which stays) to offer "Log it?".
  const done = () =>
    startTransition(async () => {
      setError(null);
      const r = await callAction(() => markStepDone(step.id));
      if (!r.ok) return setError(r.message);
      onDone(r.data);
    });
  return (
    <div className="flex flex-wrap items-center gap-x-1">
      <Button variant="secondary" className="min-h-10 px-4 text-sm" onClick={done} disabled={pending}>
        {pending ? "…" : "Done"}
      </Button>
      <AddPlanButton
        defaults={{ ...planDefaults, action: step.text, step_id: step.id }}
        items={[]}
        today={today}
        label="Make it a plan"
        className="min-h-10 px-3 text-sm"
      />
      <Button variant="quiet" className="min-h-10 px-3 text-sm" onClick={() => setEditing(true)}>
        Edit
      </Button>
      <MoveStep id={step.id} direction="up" disabled={first} />
      <MoveStep id={step.id} direction="down" disabled={last} />
      {error ? (
        <div className="w-full">
          <FormError message={error} />
        </div>
      ) : null}
      <Sheet open={editing} onClose={() => setEditing(false)} title="Edit step">
        <ActionForm action={editStep} onSuccess={() => setEditing(false)} actions={<SubmitButton>Save</SubmitButton>}>
          <input type="hidden" name="id" value={step.id} />
          <Field label="Step" htmlFor={`step-${step.id}`}>
            <Input id={`step-${step.id}`} name="text" required minLength={3} maxLength={160} defaultValue={step.text} data-autofocus />
          </Field>
        </ActionForm>
      </Sheet>
    </div>
  );
}

function MoveStep({ id, direction, disabled }: { id: string; direction: "up" | "down"; disabled: boolean }) {
  return (
    <ActionForm
      action={moveStep}
      className="contents"
      actions={
        <button type="submit" disabled={disabled} aria-label={direction === "up" ? "Move step up" : "Move step down"} className="min-h-10 min-w-10 text-ink-2 disabled:opacity-25">
          {direction === "up" ? "↑" : "↓"}
        </button>
      }
    >
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="direction" value={direction} />
    </ActionForm>
  );
}
