"use client";
/**
 * Plan buttons used on Today and on a plan's own page:
 *   - AddPlanButton: the "If …, then I …" form in a sheet.
 *   - PlanRowActions: "Start 10 minutes" and "Done" for one plan.
 */
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createPlan, markPlanDone, startPlanTimer, updatePlan } from "@/lib/actions/plans";
import { PLAN_ACTION_HINT } from "@/lib/rules";
import type { LocalDate, LocalTime } from "@/lib/time";
import { ActionForm } from "./ActionForm";
import { callAction } from "./callAction";
import { Sheet } from "./Sheet";
import { SubmitButton } from "./SubmitButton";
import { Button, Field, FormError, Input, Select, Textarea } from "./ui";

type ItemOption = { id: string; title: string };

export type PlanDefaults = {
  id?: string;
  date: LocalDate;
  time: LocalTime;
  trigger_place?: string | null;
  action?: string;
  item_id?: string | null;
  /** "Make it a plan" on a step (v2 §4.2): the plan is linked to the step. */
  step_id?: string | null;
};

/** The shared fields of the plan form. */
function PlanFields({ defaults, items, today }: { defaults: PlanDefaults; items: ItemOption[]; today: LocalDate }) {
  return (
    <>
      {defaults.id ? <input type="hidden" name="id" value={defaults.id} /> : null}
      {defaults.step_id ? <input type="hidden" name="step_id" value={defaults.step_id} /> : null}
      <p className="text-sm font-medium text-ink-2">If…</p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Day" htmlFor="date">
          <Input id="date" name="date" type="date" required min={today} defaultValue={defaults.date} />
        </Field>
        <Field label="Time" htmlFor="time">
          <Input id="time" name="time" type="time" required defaultValue={defaults.time} />
        </Field>
      </div>
      <Field label="Where (optional)" htmlFor="trigger_place">
        <Input id="trigger_place" name="trigger_place" placeholder="at my desk, after coffee" defaultValue={defaults.trigger_place ?? ""} />
      </Field>
      <Field label="…then I" htmlFor="action" hint={PLAN_ACTION_HINT}>
        <Textarea id="action" name="action" required rows={2} placeholder="open the draft and write the intro" defaultValue={defaults.action ?? ""} />
      </Field>
      {items.length > 0 && !defaults.step_id ? (
        <Field label="For which item? (optional)" htmlFor="item_id">
          <Select id="item_id" name="item_id" defaultValue={defaults.item_id ?? ""}>
            <option value="">None</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.title}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
    </>
  );
}

export function AddPlanButton({
  defaults,
  items,
  today,
  label = "+ Add an if-then plan",
  variant = "quiet",
  className,
}: {
  defaults: PlanDefaults;
  items: ItemOption[];
  today: LocalDate;
  label?: string;
  variant?: "primary" | "secondary" | "quiet";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} className={className ?? (variant === "quiet" ? "min-h-10 px-0 text-sm" : "w-full")} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="New if-then plan">
        <ActionForm action={createPlan} onSuccess={() => setOpen(false)} actions={<SubmitButton>Save plan</SubmitButton>}>
          <PlanFields defaults={defaults} items={items} today={today} />
        </ActionForm>
      </Sheet>
    </>
  );
}

export function EditPlanButton({ defaults, items, today }: { defaults: PlanDefaults; items: ItemOption[]; today: LocalDate }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  return (
    <>
      <Button variant="quiet" className="min-h-10 px-0 text-sm" onClick={() => setOpen(true)}>
        Change time or wording
      </Button>
      {note ? <p className="text-sm text-ink-3">{note}</p> : null}
      <Sheet open={open} onClose={() => setOpen(false)} title="Change plan">
        <ActionForm
          action={updatePlan}
          onSuccess={({ reminderMoved }) => {
            setOpen(false);
            setNote(reminderMoved ? "Saved. The reminder moved with it." : "Saved. Its reminder had already gone out, so no new one.");
          }}
          actions={<SubmitButton>Save changes</SubmitButton>}
        >
          <PlanFields defaults={defaults} items={items} today={today} />
        </ActionForm>
      </Sheet>
    </>
  );
}

export function PlanRowActions({ planId, done, showStart = true }: { planId: string; done: boolean; showStart?: boolean }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  if (done) return <p className="text-sm text-calm">Done</p>;

  const start = () =>
    startTransition(async () => {
      setError(null);
      const result = await callAction(() => startPlanTimer(planId));
      if (!result.ok) return setError(result.message);
      router.push(`/plans/${planId}`);
    });

  return (
    <div className="flex flex-col gap-2">
      <div className="flex gap-2">
        {showStart ? (
          <Button variant="secondary" className="min-h-10 px-4 text-sm" onClick={start} disabled={pending}>
            {pending ? "Starting…" : "Start 10 minutes"}
          </Button>
        ) : null}
        <ActionForm
          action={markPlanDone}
          className="contents"
          actions={
            <SubmitButton variant={showStart ? "quiet" : "secondary"} className="min-h-10 text-sm" pendingLabel="…">
              {showStart ? "Done" : "Mark this plan done"}
            </SubmitButton>
          }
        >
          <input type="hidden" name="id" value={planId} />
        </ActionForm>
      </div>
      <FormError message={error} />
    </div>
  );
}
