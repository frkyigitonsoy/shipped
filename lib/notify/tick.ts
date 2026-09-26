/**
 * The scheduler's compose step (v2 §9.4): between materialise and claim, write
 * AI text for the next few morning / plan / evening notifications.
 *
 *   - only unsent rows due in the next 10 minutes, not yet composed, 5 per tick;
 *   - one at a time, stopping once the tick has used 35 seconds (the rest are
 *     picked up next minute, or go out with their template);
 *   - skipped entirely for a user with AI notifications switched off.
 * Sending never waits for this: a row without AI text simply sends its template.
 */
import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { callClaude, TIMEOUTS } from "@/lib/ai/client";
import { FAST } from "@/lib/ai/models";
import { NOTIFY_SYSTEM, notifyOutputSchema } from "@/lib/ai/prompts/notify";
import type { Database } from "@/lib/supabase/database.types";
import { composeNotification, rejectNotifyText } from "./compose";
import { loadNotifyFacts } from "./load";

export const COMPOSE_WINDOW_MS = 10 * 60_000;
export const COMPOSE_BATCH = 5;
export const COMPOSE_BUDGET_MS = 35_000;

type Db = SupabaseClient<Database>;
export type ComposeUser = { user_id: string; timezone: string; ramp_level: number; ai_notifications: boolean; notification_language: string };

export async function composeDueNotifications(
  db: Db,
  usersById: Map<string, ComposeUser>,
  now: Date,
  tickStartedMs: number,
): Promise<{ composed: number; fallback: number; skipped: number }> {
  const counts = { composed: 0, fallback: 0, skipped: 0 };
  const { data: rows, error } = await db
    .from("notifications")
    .select("id, user_id, kind, fire_at, dedupe_key")
    .is("sent_at", null)
    .is("ai_status", null)
    .in("kind", ["morning", "plan", "evening"])
    .gte("fire_at", now.toISOString())
    .lte("fire_at", new Date(now.getTime() + COMPOSE_WINDOW_MS).toISOString())
    .order("fire_at")
    .limit(COMPOSE_BATCH * 4);
  if (error) {
    console.error("[tick] compose: couldn't list rows:", error.message);
    return counts;
  }

  let done = 0;
  for (const row of rows ?? []) {
    if (done >= COMPOSE_BATCH) break;
    if (Date.now() - tickStartedMs > COMPOSE_BUDGET_MS) break;
    const user = usersById.get(row.user_id);
    if (!user || !user.ai_notifications) continue; // off: templates only, no AI calls
    done++;
    let update: Database["public"]["Tables"]["notifications"]["Update"];
    try {
      const facts = await loadNotifyFacts(db, user, row);
      if (!facts) continue;
      const result = await composeNotification(facts, user.notification_language, (prompt) =>
        callClaude(
          { db, userId: row.user_id, tz: user.timezone, now },
          {
            feature: "notify",
            model: FAST,
            system: NOTIFY_SYSTEM,
            prompt,
            schema: notifyOutputSchema,
            timeoutMs: TIMEOUTS.notify,
            maxTokens: 300,
            temperature: 0.3,
            retryInvalid: false, // no retry for notifications: the template goes out instead
            validate: (out) => rejectNotifyText(out, facts), // logged as ok = false when it fails
          },
        ),
      );
      update =
        result.status === "ok"
          ? { ai_title: result.title, ai_body: result.body, ai_status: "ok", ai_generated_at: new Date().toISOString() }
          : { ai_status: result.status, ai_generated_at: new Date().toISOString() };
      counts[result.status === "ok" ? "composed" : result.status]++;
    } catch (err) {
      console.error("[tick] compose failed:", err);
      update = { ai_status: "fallback", ai_generated_at: new Date().toISOString() };
      counts.fallback++;
    }
    // Only while still unsent: a row claimed meanwhile keeps whatever it went out with.
    await db.from("notifications").update(update).eq("id", row.id).is("sent_at", null);
  }
  return counts;
}
