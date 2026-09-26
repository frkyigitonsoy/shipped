"use server";
/**
 * Saving settings (spec §9.7): times, time zone, names, the forgiveness line.
 *
 * Daily reminders for today may already exist (the scheduler creates them at
 * the first tick after local midnight). If you move your morning time from
 * 09:00 to 08:00 at 07:00, or change time zone, every unsent reminder moves to
 * match. Users may update their own *unsent* notification rows; sent ones are history.
 */
import { dbFailure } from "@/lib/db-errors";
import { checkCapChange } from "@/lib/rules";
import { refreshAll } from "@/lib/refresh";
import { DAY_REMINDER_TIME, dateFromKey } from "@/lib/schedule";
import { firstIssue, formToObject, settingsSchema } from "@/lib/schemas";
import { zonedToUtc } from "@/lib/time";
import { findViewer } from "@/lib/viewer";
import { fail, ok, type FormState } from "./result";

export async function saveSettings(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail("You've been logged out. Log in again and retry.");

  const parsed = settingsSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const s = parsed.data;

  const { count: activeCount } = await viewer.supabase.from("tracks").select("*", { count: "exact", head: true }).eq("status", "active");
  const cap = checkCapChange(s.max_active_tracks, activeCount ?? 0);
  if (!cap.ok) return cap;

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
      max_active_tracks: s.max_active_tracks,
    })
    .eq("user_id", viewer.userId);
  if (error) return dbFailure("saveSettings", error);

  // Re-time every daily reminder that hasn't gone out yet, using the date in its
  // own key ("morning:2026-09-26"). Times, and above all the time zone, may have
  // changed. Moving to New York at 02:00 Istanbul time must turn tomorrow's
  // 09:00-Istanbul row into 09:00-New-York, not leave it firing at 02:00 EDT.
  // A row whose new time is already long past is skipped by the scheduler's
  // stale rule instead of arriving in the middle of the night.
  const timeFor: Record<string, string> = {
    morning: s.morning_time,
    evening: s.evening_time,
    review: s.review_time,
    gate_due: DAY_REMINDER_TIME,
    park_review: DAY_REMINDER_TIME,
  };
  const { data: pending, error: pErr } = await viewer.supabase
    .from("notifications")
    .select("id, kind, dedupe_key")
    .in("kind", Object.keys(timeFor))
    .is("sent_at", null);
  if (pErr) return dbFailure("saveSettings: reminders", pErr);
  for (const row of pending ?? []) {
    const date = dateFromKey(row.dedupe_key);
    const time = timeFor[row.kind];
    if (!date || !time) continue;
    const { error: mErr } = await viewer.supabase
      .from("notifications")
      .update({ fire_at: zonedToUtc(date, time, s.timezone).toISOString() })
      .eq("id", row.id)
      .is("sent_at", null);
    if (mErr) return dbFailure("saveSettings: reminders", mErr);
  }
  // (If today stops being review day, the scheduler notices at send time and
  // skips the pending review reminder; see skipReason in lib/schedule.ts.)

  refreshAll();
  return ok(null);
}
