"use server";
/**
 * Saving settings (spec §9.7): times, time zone, names, the forgiveness line.
 *
 * Recurring reminders for *today* may already exist (the scheduler creates
 * them at the first tick after midnight). If you move your morning time from
 * 09:00 to 08:00 at 07:00, today's unsent morning reminder moves too. Users may
 * update their own *unsent* notification rows; sent ones are history.
 */
import { dbFailure } from "@/lib/db-errors";
import { refreshAll } from "@/lib/refresh";
import { dedupeKey } from "@/lib/schedule";
import { firstIssue, formToObject, settingsSchema } from "@/lib/schemas";
import { localDate, zonedToUtc } from "@/lib/time";
import { findViewer } from "@/lib/viewer";
import { fail, ok, type FormState } from "./result";

export async function saveSettings(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail("You've been logged out. Log in again and retry.");

  const parsed = settingsSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const s = parsed.data;

  const { error } = await viewer.supabase
    .from("settings")
    .update({
      timezone: s.timezone,
      morning_time: s.morning_time,
      evening_time: s.evening_time,
      review_dow: s.review_dow,
      review_time: s.review_time,
      display_name: s.display_name ?? null,
      partner_name: s.partner_name ?? null,
      partner_email: s.partner_email ?? null,
      forgiveness_line: s.forgiveness_line,
    })
    .eq("user_id", viewer.userId);
  if (error) return dbFailure("saveSettings", error);

  // Re-time today's recurring reminders that haven't gone out yet.
  const today = localDate(viewer.now, s.timezone);
  const moves = [
    { key: dedupeKey.morning(today), time: s.morning_time },
    { key: dedupeKey.evening(today), time: s.evening_time },
    { key: dedupeKey.review(today), time: s.review_time },
  ];
  for (const m of moves) {
    await viewer.supabase
      .from("notifications")
      .update({ fire_at: zonedToUtc(today, m.time, s.timezone).toISOString() })
      .eq("dedupe_key", m.key)
      .is("sent_at", null);
  }
  // (If today stops being review day, the scheduler notices at send time and
  // skips the pending review reminder; see app/api/tick/route.ts.)

  refreshAll();
  return ok(null);
}
