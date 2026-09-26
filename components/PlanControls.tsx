"use client";
/**
 * Plan buttons used on Today and on a plan's own page:
 *   - AddPlanButton: the "If …, then I …" form in a sheet.
 *   - PlanRowActions: "Start 10 minutes" and "Done" for one plan.
 */
import { useRef, useState, useTransition } from "react";
import { checkPlanWording } from "@/lib/actions/coach";
import type { PlanAdvice } from "@/lib/coach/checks";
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
      {/* No picker shown (e.g. "Make it a plan" on an item page): keep the item link anyway. */}
      {defaults.item_id && (items.length === 0 || defaults.step_id) ? <input type="hidden" name="item_id" value={defaults.item_id} /> : null}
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

/** How long the plan check may take before the plan simply saves (it never blocks). */
const PLAN_CHECK_WAIT_MS = 6_000;

/**
 * The plan check (v2 §7.4), wired into the plan forms: on save, the wording is
 * checked first; a vague action gets one suggestion with "Use suggestion" /
 * "Keep mine". No answer, AI off, or slow: the plan saves as written.
 */
function usePlanCheck() {
  const [advice, setAdvice] = useState<Extract<PlanAdvice, { ok: false }> | null>(null);
  const [checking, setChecking] = useState(false);
  const skipNext = useRef(false);
  const formRef = useRef<HTMLFormElement | null>(null);

  const beforeSubmit = async (form: HTMLFormElement) => {
    formRef.current = form;
    if (skipNext.current) {
      skipNext.current = false;
      return true;
    }
    const data = new FormData(form);
    setChecking(true);
    const timeout = new Promise<PlanAdvice>((resolve) => window.setTimeout(() => resolve({ ok: true }), PLAN_CHECK_WAIT_MS));
    const answer = await Promise.race([
      checkPlanWording({ action: String(data.get("action") ?? ""), when: `${data.get("date")} ${data.get("time")}`, place: String(data.get("trigger_place") ?? "") || null }).catch(
        (): PlanAdvice => ({ ok: true }),
      ),
      timeout,
    ]);
    setChecking(false);
    if (answer.ok) return true;
    setAdvice(answer);
    return false;
  };

  const resubmit = (suggestion?: string) => {
    const form = formRef.current;
    if (!form) return;
    if (suggestion) {
      const field = form.querySelector<HTMLTextAreaElement>('textarea[name="action"]');
      if (field) field.value = suggestion;
    }
    setAdvice(null);
    skipNext.current = true;
    form.requestSubmit();
  };

  const panel = advice ? (
    <div className="flex flex-col gap-2 rounded-lg border border-rule bg-paper-2 px-4 py-3" role="status">
      <p className="text-[15px]">{advice.issue}</p>
      <p className="text-[15px] text-ink-2">Suggestion: “{advice.suggestion}”</p>
      <div className="grid grid-cols-2 gap-2">
        <Button className="min-h-10 text-sm" onClick={() => resubmit(advice.suggestion)}>
          Use suggestion
        </Button>
        <Button variant="secondary" className="min-h-10 text-sm" onClick={() => resubmit()}>
          Keep mine
        </Button>
      </div>
    </div>
  ) : checking ? (
    <p className="text-sm text-ink-3" role="status">
      Checking the wording…
    </p>
  ) : null;

  return { beforeSubmit, panel };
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
  const check = usePlanCheck();
  return (
    <>
      <Button variant={variant} className={className ?? (variant === "quiet" ? "min-h-10 px-0 text-sm" : "w-full")} onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title="New if-then plan">
        <ActionForm action={createPlan} onSuccess={() => setOpen(false)} beforeSubmit={check.beforeSubmit} actions={<SubmitButton>Save plan</SubmitButton>}>
          <PlanFields defaults={defaults} items={items} today={today} />
          {check.panel}
        </ActionForm>
      </Sheet>
    </>
  );
}

export function EditPlanButton({ defaults, items, today }: { defaults: PlanDefaults; items: ItemOption[]; today: LocalDate }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const check = usePlanCheck();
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
          beforeSubmit={check.beforeSubmit}
          actions={<SubmitButton>Save changes</SubmitButton>}
        >
          <PlanFields defaults={defaults} items={items} today={today} />
          {check.panel}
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
