"use server";
/**
 * Focused work blocks (v2 §3.3, §4.4, ADR 0016).
 *
 * Starting a block writes the block row and its "Block done. Log what moved?"
 * notification at started_at + planned_minutes, so the phone buzzes even with
 * the app closed. Finish marks it completed (it counts towards the ramp);
 * Stop early saves it with completed = false, and nothing implies failure.
 *
 * One block runs at a time: starting a new one closes any still open. A block
 * whose full time had already passed counts as completed; one cut short doesn't.
 */
import { dbFailure } from "@/lib/db-errors";
import { refreshAll } from "@/lib/refresh";
import { blockTimerNotification } from "@/lib/schedule";
import { finishBlockSchema, firstIssue, formToObject, startBlockSchema } from "@/lib/schemas";
import { findViewer, type Viewer } from "@/lib/viewer";
import { fail, ok, type FormState } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

async function closeOpenBlocks(viewer: Viewer) {
  const { data: open } = await viewer.supabase.from("blocks").select("id, started_at, planned_minutes").is("ended_at", null);
  for (const b of open ?? []) {
    const due = new Date(b.started_at).getTime() + b.planned_minutes * 60_000;
    const { error } = await viewer.supabase
      .from("blocks")
      .update({ ended_at: viewer.now.toISOString(), completed: viewer.now.getTime() >= due })
      .eq("id", b.id)
      .is("ended_at", null);
    if (error) return dbFailure("closeOpenBlocks", error);
  }
  return ok(null);
}

export async function startBlock(_prev: FormState<{ id: string }>, form: FormData): Promise<FormState<{ id: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = startBlockSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const input = parsed.data;

  // The item's own track wins, so a block can't be filed under the wrong track.
  let trackId = input.track_id ?? null;
  if (input.item_id) {
    const { data: item } = await viewer.supabase.from("items").select("id, track_id").eq("id", input.item_id).maybeSingle();
    if (!item) return fail("That item doesn't exist.");
    trackId = item.track_id;
  }

  const closed = await closeOpenBlocks(viewer);
  if (!closed.ok) return closed;

  const startedAt = viewer.now;
  const { data: block, error } = await viewer.supabase
    .from("blocks")
    .insert({
      user_id: viewer.userId,
      track_id: trackId,
      item_id: input.item_id ?? null,
      planned_minutes: input.planned_minutes,
      started_at: startedAt.toISOString(),
    })
    .select("id")
    .single();
  if (error) return dbFailure("startBlock", error);

  const { error: nErr } = await viewer.supabase
    .from("notifications")
    .insert(blockTimerNotification(viewer.userId, block.id, startedAt, input.planned_minutes));
  if (nErr) return dbFailure("startBlock: notification", nErr);

  refreshAll();
  return ok({ id: block.id });
}

/** Finish (completed = true) or stop early (completed = false). Only an open block changes. */
export async function finishBlock(_prev: FormState<{ completed: boolean }>, form: FormData): Promise<FormState<{ completed: boolean }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = finishBlockSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { data, error } = await viewer.supabase
    .from("blocks")
    .update({ ended_at: viewer.now.toISOString(), completed: parsed.data.completed })
    .eq("id", parsed.data.id)
    .is("ended_at", null)
    .select("id");
  if (error) return dbFailure("finishBlock", error);
  if (!data?.length) {
    const { data: existing } = await viewer.supabase.from("blocks").select("completed").eq("id", parsed.data.id).maybeSingle();
    if (!existing) return fail("That block doesn't exist.");
    return ok({ completed: existing.completed }); // already closed (another tab): nothing to change
  }
  refreshAll();
  return ok({ completed: parsed.data.completed });
}
