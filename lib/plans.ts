/**
 * Creating an if-then plan together with its reminder, shared by the plan form
 * (lib/actions/plans.ts) and the weekly review's WOOP step (lib/actions/review.ts).
 *
 * Not a 'use server' file on purpose: these functions take an already-checked
 * viewer and must never be callable directly from the browser.
 */
import "server-only";
import { dbFailure } from "@/lib/db-errors";
import { checkPlanAction } from "@/lib/rules";
import { dedupeKey, planNotification } from "@/lib/schedule";
import { zonedToUtc } from "@/lib/time";
import type { Viewer } from "@/lib/viewer";
import { fail, ok, type ActionResult } from "@/lib/actions/result";

export type PlanInput = {
  date: string;
  time: string;
  action: string;
  trigger_place?: string | null;
  item_id?: string | null;
  /** "Make it a plan" on a step links the plan to that step (v2 §4.2). */
  step_id?: string | null;
};

/** Small grace so "now" typed at 07:30:40 still counts as 07:30. */
const PAST_GRACE_MS = 60_000;

/** Rule 3 + "not in the past"; returns the UTC trigger instant. */
export function checkPlanInput(viewer: Viewer, input: PlanInput): ActionResult<Date> {
  const rule = checkPlanAction(input.action);
  if (!rule.ok) return rule;
  const triggerAt = zonedToUtc(input.date, input.time, viewer.tz);
  if (triggerAt.getTime() < viewer.now.getTime() - PAST_GRACE_MS) {
    return fail("That time has already passed. Pick a moment that's still ahead of you.");
  }
  return ok(triggerAt);
}

/** Insert the plan, then its reminder row (spec §7.1). */
export async function insertPlan(viewer: Viewer, input: PlanInput): Promise<ActionResult<{ id: string }>> {
  const checked = checkPlanInput(viewer, input);
  if (!checked.ok) return checked;

  // A plan for a step belongs to the step's item.
  let itemId = input.item_id ?? null;
  if (input.step_id) {
    const { data: step } = await viewer.supabase.from("steps").select("item_id").eq("id", input.step_id).maybeSingle();
    if (!step) return fail("That step doesn't exist.");
    itemId = step.item_id;
  }

  const { data: plan, error } = await viewer.supabase
    .from("plans")
    .insert({
      user_id: viewer.userId,
      item_id: itemId,
      step_id: input.step_id ?? null,
      trigger_at: checked.data.toISOString(),
      trigger_place: input.trigger_place ?? null,
      action: input.action,
    })
    .select("id, user_id, trigger_at, trigger_place, action")
    .single();
  if (error) return dbFailure("insertPlan", error);

  const { error: nErr } = await viewer.supabase.from("notifications").insert(planNotification(plan, viewer.tz));
  if (nErr) return dbFailure("insertPlan: notification", nErr);
  return ok({ id: plan.id });
}

/** Mark a plan done (once). If its reminder hasn't fired, the scheduler skips it. */
export async function markPlanDoneCore(viewer: Viewer, id: string): Promise<ActionResult<null>> {
  const { data: plan } = await viewer.supabase.from("plans").select("id").eq("id", id).maybeSingle();
  if (!plan) return fail("That plan doesn't exist.");
  const { error } = await viewer.supabase.from("plans").update({ done_at: viewer.now.toISOString() }).eq("id", id).is("done_at", null);
  if (error) return dbFailure("markPlanDone", error);
  return ok(null);
}

/** Change a plan, and move its reminder if it hasn't gone out yet. */
export async function changePlan(viewer: Viewer, id: string, input: PlanInput): Promise<ActionResult<{ reminderMoved: boolean }>> {
  const checked = checkPlanInput(viewer, input);
  if (!checked.ok) return checked;

  const { data: plan, error } = await viewer.supabase
    .from("plans")
    .update({
      trigger_at: checked.data.toISOString(),
      trigger_place: input.trigger_place ?? null,
      action: input.action,
      item_id: input.item_id ?? null,
    })
    .eq("id", id)
    .select("id, user_id, trigger_at, trigger_place, action")
    .maybeSingle();
  if (error) return dbFailure("changePlan", error);
  if (!plan) return fail("That plan doesn't exist.");

  // Only unsent reminders move; the database enforces the same (ADR 0005).
  const n = planNotification(plan, viewer.tz);
  const { data: moved, error: nErr } = await viewer.supabase
    .from("notifications")
    .update({ fire_at: n.fire_at, body: n.body, url: n.url, title: n.title })
    .eq("dedupe_key", dedupeKey.plan(plan.id))
    .is("sent_at", null)
    .select("id");
  if (nErr) return dbFailure("changePlan: notification", nErr);
  return ok({ reminderMoved: (moved ?? []).length > 0 });
}
