"use server";
/**
 * Settings for AI-written notifications (v2 §9.5): the on/off switch, the
 * language, and previews of the morning and evening text from current data,
 * with "Send as test push".
 */
import { z } from "zod";
import { callClaude, TIMEOUTS } from "@/lib/ai/client";
import { FAST } from "@/lib/ai/models";
import { NOTIFY_SYSTEM, notifyOutputSchema } from "@/lib/ai/prompts/notify";
import { dbFailure } from "@/lib/db-errors";
import { EnvError } from "@/lib/env";
import { composeNotification, rejectNotifyText } from "@/lib/notify/compose";
import { loadNotifyFacts } from "@/lib/notify/load";
import { sendPush } from "@/lib/push";
import { refreshAll } from "@/lib/refresh";
import { COPY, morningBody } from "@/lib/schedule";
import { firstIssue, formToObject } from "@/lib/schemas";
import { dayBounds, zonedToUtc } from "@/lib/time";
import { findViewer } from "@/lib/viewer";
import { fail, ok, unexpected, type ActionResult, type FormState } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

const prefsSchema = z.object({
  ai_notifications: z.preprocess((v) => v === "on" || v === "true", z.boolean()),
  notification_language: z.enum(["auto", "en", "tr"], { error: "Pick a language." }),
});

export async function saveNotificationPrefs(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = prefsSchema.safeParse(formToObject(form));
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { error } = await viewer.supabase.from("settings").update(parsed.data).eq("user_id", viewer.userId);
  if (error) return dbFailure("saveNotificationPrefs", error);
  refreshAll();
  return ok(null);
}

export type Preview = { title: string; body: string; source: "ai" | "template" | "skipped"; note: string | null };

/** Compose the morning or evening notification from current data, without sending or storing it. */
export async function previewNotification(kind: "morning" | "evening"): Promise<ActionResult<Preview>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  if (kind !== "morning" && kind !== "evening") return fail("Unknown notification.");
  const s = viewer.settings;
  const time = kind === "morning" ? s.morning_time : s.evening_time;
  const fireAt = zonedToUtc(viewer.today, time.slice(0, 5), viewer.tz);

  // The template, exactly as the scheduler would send it.
  let template: { title: string; body: string };
  if (kind === "morning") {
    const { start, end } = dayBounds(viewer.today, viewer.tz);
    const { data: first } = await viewer.supabase
      .from("plans")
      .select("id, user_id, trigger_at, trigger_place, action")
      .is("done_at", null)
      .gte("trigger_at", start)
      .lt("trigger_at", end)
      .order("trigger_at")
      .limit(1)
      .maybeSingle();
    template = { title: "Today's first step", body: morningBody(first, viewer.tz) };
  } else {
    template = { title: "Shipped log", body: COPY.evening };
  }
  if (!s.ai_notifications) return ok({ ...template, source: "template", note: "AI-written notifications are off." });

  const user = { user_id: viewer.userId, timezone: viewer.tz, ramp_level: s.ramp_level };
  const facts = await loadNotifyFacts(viewer.supabase, user, { kind, fire_at: fireAt.toISOString(), dedupe_key: `${kind}:${viewer.today}` });
  if (!facts) return ok({ ...template, source: "template", note: null });
  const result = await composeNotification(facts, s.notification_language, (prompt) =>
    callClaude(
      { db: viewer.supabase, userId: viewer.userId, tz: viewer.tz, now: viewer.now },
      {
        feature: "notify",
        model: FAST,
        system: NOTIFY_SYSTEM,
        prompt,
        schema: notifyOutputSchema,
        timeoutMs: TIMEOUTS.notify,
        maxTokens: 300,
        temperature: 0.3,
        retryInvalid: false,
        validate: (out) => rejectNotifyText(out, facts),
      },
    ),
  );
  if (result.status === "ok") return ok({ title: result.title, body: result.body, source: "ai", note: null });
  if (result.status === "skipped") return ok({ ...template, source: "skipped", note: `Tonight's would be skipped: ${result.reason}.` });
  return ok({ ...template, source: "template", note: `The template would go out (${result.reason}).` });
}

const pushSchema = z.object({ title: z.string().trim().min(1).max(80), body: z.string().trim().min(1).max(300) });

/** Send a previewed text to your own devices, as a test. */
export async function sendPreviewPush(input: { title: string; body: string }): Promise<ActionResult<{ delivered: number }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = pushSchema.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { data: subs, error } = await viewer.supabase.from("push_subscriptions").select("id, endpoint, p256dh, auth");
  if (error) return dbFailure("sendPreviewPush", error);
  if (!subs || subs.length === 0) return fail("No device has notifications enabled yet. Enable them above first.");
  try {
    const outcomes = await sendPush(subs, { ...parsed.data, url: "/settings", tag: "preview" });
    const delivered = outcomes.filter((o) => o.ok).length;
    if (delivered === 0) return fail("The push service refused the message. Try Reconnect this device above.");
    return ok({ delivered });
  } catch (err) {
    if (err instanceof EnvError) return fail(err.message);
    return unexpected("sendPreviewPush", err);
  }
}
