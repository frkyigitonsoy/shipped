"use server";
/**
 * If-then plans (spec rule 3, §7.1).
 *
 * A plan is "If <time/place>, then I <action>". Saving one also writes its
 * notification row immediately (kind 'plan', dedupe key 'plan:<id>'), so the
 * scheduler only has to send it when the time comes. Editing the time moves
 * the row, but only while it's unsent. Once a reminder has gone out, it's history.
 */
import { timerNotification } from "@/lib/schedule";
import { firstIssue, formToObject, planEditSchema, planIdSchema, planSchema } from "@/lib/schemas";
import { dbFailure } from "@/lib/db-errors";
import { changePlan, insertPlan } from "@/lib/plans";
import { refreshAll } from "@/lib/refresh";
import { findViewer } from "@/lib/viewer";
import { fail, ok, type ActionResult, type FormState } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

export async function createPlan(_prev: FormState<{ id: string }>, form: FormData): Promise<FormState<{ id: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = planSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  // Inserts the plan and, right away, its reminder row (lib/plans.ts).
  const result = await insertPlan(viewer, parsed.data);
  if (result.ok) refreshAll();
  return result;
}

export async function updatePlan(_prev: FormState<{ reminderMoved: boolean }>, form: FormData): Promise<FormState<{ reminderMoved: boolean }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = planEditSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  // Moves the reminder too, but only if it hasn't gone out yet.
  const result = await changePlan(viewer, parsed.data.id, parsed.data);
  if (result.ok) refreshAll();
  return result;
}

export async function markPlanDone(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = planIdSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  // done_at is only set once (the first time). If its reminder hasn't fired
  // yet, the scheduler sees done_at and skips it.
  const { error } = await viewer.supabase
    .from("plans")
    .update({ done_at: viewer.now.toISOString() })
    .eq("id", parsed.data.id)
    .is("done_at", null);
  if (error) return dbFailure("markPlanDone", error);
  refreshAll();
  return ok(null);
}

/**
 * "Start 10 minutes" on a plan: schedules the "10 minutes done" notification
 * and returns the start instant, so the screen can count down from it.
 */
export async function startPlanTimer(planId: string): Promise<ActionResult<{ startedAt: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = planIdSchema.safeParse({ id: planId });
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { data: plan } = await viewer.supabase.from("plans").select("id").eq("id", planId).maybeSingle();
  if (!plan) return fail("That plan doesn't exist.");

  const startedAt = viewer.now;
  const { error } = await viewer.supabase
    .from("notifications")
    .insert(timerNotification(viewer.userId, plan.id, startedAt, `/plans/${plan.id}`));
  if (error) return dbFailure("startPlanTimer", error);
  return ok({ startedAt: startedAt.toISOString() });
}
