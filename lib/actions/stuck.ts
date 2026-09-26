"use server";
/**
 * The freeze protocol (spec §1.4, §9.4): name the feeling, read your
 * forgiveness line, shrink the step to 10 minutes, start a timer.
 *
 * Starting the timer writes two rows: the stuck event (what you felt, the tiny
 * step) and a 'stuck_timer' notification 10 minutes out, so your phone buzzes
 * even if you close the app. "Another 10" is a new notification; the dedupe
 * key includes the start time, so each round is its own reminder.
 */
import { dbFailure } from "@/lib/db-errors";
import { refreshAll } from "@/lib/refresh";
import { timerNotification } from "@/lib/schedule";
import { firstIssue, formToObject, stuckIdSchema, stuckStartSchema } from "@/lib/schemas";
import type { Json } from "@/lib/supabase/database.types";
import { findViewer } from "@/lib/viewer";
import { fail, ok, type ActionResult, type FormState } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

export async function startStuck(
  _prev: FormState<{ id: string; startedAt: string; tinyStep: string }>,
  form: FormData,
): Promise<FormState<{ id: string; startedAt: string; tinyStep: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = stuckStartSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const startedAt = viewer.now;
  let options: Json | null = null;
  if (parsed.data.ai_options) {
    try {
      const list = JSON.parse(parsed.data.ai_options);
      if (Array.isArray(list) && list.every((o) => typeof o === "string")) options = list.slice(0, 3);
    } catch {
      /* not JSON: keep null */
    }
  }
  const { data: event, error } = await viewer.supabase
    .from("stuck_events")
    .insert({
      user_id: viewer.userId,
      feeling: parsed.data.feeling,
      tiny_step: parsed.data.tiny_step,
      started_at: startedAt.toISOString(),
      item_id: parsed.data.item_id ?? null,
      ai_message: parsed.data.ai_message ?? null,
      ai_options: options,
      chosen_option: options ? (parsed.data.chosen_option ?? null) : null,
    })
    .select("id")
    .single();
  if (error) return dbFailure("startStuck", error);

  const { error: nErr } = await viewer.supabase.from("notifications").insert(timerNotification(viewer.userId, event.id, startedAt, `/stuck?resume=${event.id}`));
  if (nErr) return dbFailure("startStuck: notification", nErr);

  return ok({ id: event.id, startedAt: startedAt.toISOString(), tinyStep: parsed.data.tiny_step });
}

export async function anotherTen(id: string): Promise<ActionResult<{ startedAt: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = stuckIdSchema.safeParse({ id });
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { data: event } = await viewer.supabase.from("stuck_events").select("id").eq("id", id).maybeSingle();
  if (!event) return fail("That session doesn't exist anymore. Start again from Today.");

  const startedAt = viewer.now;
  const { error } = await viewer.supabase.from("notifications").insert(timerNotification(viewer.userId, event.id, startedAt, `/stuck?resume=${event.id}`));
  if (error) return dbFailure("anotherTen", error);
  return ok({ startedAt: startedAt.toISOString() });
}

/** Close the session: `finished` records whether you did the ten minutes (true) or stepped away (false). */
export async function finishStuck(id: string, finished: boolean): Promise<ActionResult<null>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = stuckIdSchema.safeParse({ id });
  if (!parsed.success) return fail(firstIssue(parsed.error));

  const { error } = await viewer.supabase.from("stuck_events").update({ finished }).eq("id", id);
  if (error) return dbFailure("finishStuck", error);
  refreshAll();
  return ok(null);
}
