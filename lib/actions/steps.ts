"use server";
/**
 * Steps on an item (v2 §3.2, §4.2, ADR 0016): an ordered list of concrete
 * moves. Add, edit, reorder (up/down), mark done. Never deleted.
 *
 * Accepting an AI proposal ("add_step", "complete_step", a break-it-down list)
 * goes through these same actions (principle 2: one path for writes).
 */
import { dbFailure } from "@/lib/db-errors";
import { refreshAll } from "@/lib/refresh";
import { editStepSchema, firstIssue, formToObject, moveSchema, newStepSchema, stepIdSchema } from "@/lib/schemas";
import { appendSteps, completeStepCore } from "@/lib/steps";
import { findViewer } from "@/lib/viewer";
import { fail, ok, type ActionResult, type FormState } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

export async function addStep(_prev: FormState<{ id: string }>, form: FormData): Promise<FormState<{ id: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = newStepSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const result = await appendSteps(viewer, parsed.data.item_id, [parsed.data.text], "manual");
  if (!result.ok) return result;
  refreshAll();
  return ok({ id: result.data.ids[0]! });
}

export async function editStep(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = editStepSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { data, error } = await viewer.supabase.from("steps").update({ text: parsed.data.text }).eq("id", parsed.data.id).select("id");
  if (error) return dbFailure("editStep", error);
  if (!data?.length) return fail("That step doesn't exist.");
  refreshAll();
  return ok(null);
}

/** Swap a step with its neighbour among the item's steps; positions become 0, 1, 2… */
export async function moveStep(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = moveSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { data: step } = await viewer.supabase.from("steps").select("id, item_id").eq("id", parsed.data.id).maybeSingle();
  if (!step) return fail("That step doesn't exist.");
  const { data: all } = await viewer.supabase.from("steps").select("id, position").eq("item_id", step.item_id).order("position").order("created_at");
  const order = [...(all ?? [])];
  const from = order.findIndex((s) => s.id === step.id);
  const to = parsed.data.direction === "up" ? from - 1 : from + 1;
  if (from === -1 || to < 0 || to >= order.length) return ok(null);
  [order[from], order[to]] = [order[to]!, order[from]!];
  for (const [index, s] of order.entries()) {
    if (s.position === index) continue;
    const { error } = await viewer.supabase.from("steps").update({ position: index }).eq("id", s.id);
    if (error) return dbFailure("moveStep", error);
  }
  refreshAll();
  return ok(null);
}

export async function completeStep(_prev: FormState<{ text: string; itemId: string }>, form: FormData): Promise<FormState<{ text: string; itemId: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = stepIdSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const result = await completeStepCore(viewer, parsed.data.id);
  if (result.ok) refreshAll();
  return result;
}

/** The same, called from a button (so the list, which stays on screen, gets the answer). */
export async function markStepDone(id: string): Promise<ActionResult<{ text: string; itemId: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = stepIdSchema.safeParse({ id });
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const result = await completeStepCore(viewer, parsed.data.id);
  if (result.ok) refreshAll();
  return result;
}

/** Undo a mis-tap: the step is open again. */
export async function reopenStep(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = stepIdSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { error } = await viewer.supabase.from("steps").update({ done_at: null }).eq("id", parsed.data.id);
  if (error) return dbFailure("reopenStep", error);
  refreshAll();
  return ok(null);
}
