/**
 * POST /api/tick: the scheduler (spec §7.2). The heart of the system.
 *
 * pg_cron calls this every minute (supabase/cron.sql, ADR 0007). Each call
 * does the same steps, and every step is safe to repeat (ADR 0008):
 *
 *   1. MATERIALISE: make sure today's recurring reminders exist as rows.
 *      "Insert … on conflict do nothing": rows that already exist are ignored,
 *      so running this every minute creates each reminder exactly once.
 *   2. CLAIM: atomically take the due, unsent rows and stamp them sent, in
 *      one SQL statement (claim_due_notifications). Only rows *this* run claimed
 *      get sent, so two overlapping runs can never send the same one.
 *   3. SEND: push each claimed row to its owner's devices. Too-late rows (>2 h)
 *      are skipped, not sent. Failures are written on the row, not retried.
 *   4. PARTNER EMAIL: once a week (added in M4).
 *
 * This is the only code that uses the service-role key (spec rule 8): it acts
 * for every user, with no one logged in. The key never leaves the server.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { requireEnv } from "@/lib/env";
import { sendPush } from "@/lib/push";
import { buildDailyNotifications, morningBody, partitionStale, planIdFromKey, skipReason, type NewNotification } from "@/lib/schedule";
import { createServiceClient } from "@/lib/supabase/service";
import { dayBounds, localDate } from "@/lib/time";

export const runtime = "nodejs"; // web-push needs Node's crypto (not the Edge runtime)
export const maxDuration = 60; // seconds; a normal tick takes well under one
export const dynamic = "force-dynamic"; // never cache: every call must do the work

/** At most this many notifications per tick; the rest wait for the next minute. */
const BATCH_SIZE = 50;

/**
 * Is the caller pg_cron? Compare the Authorization header with the secret.
 * We hash both sides first so they're the same length, then compare with
 * timingSafeEqual, which takes the same time wherever the first difference is.
 * A plain `===` stops at the first wrong character, and that timing difference
 * can, in principle, leak the secret one character at a time.
 */
function isAuthorized(header: string | null, secret: string): boolean {
  const given = createHash("sha256").update(header ?? "").digest();
  const expected = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(given, expected);
}

export async function POST(request: Request): Promise<Response> {
  const startedMs = Date.now();

  let secret: string;
  try {
    secret = requireEnv(
      ["TICK_SECRET", "SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"],
      "The scheduler",
    ).TICK_SECRET;
  } catch (err) {
    console.error(String(err)); // names the missing variables in the server log
    return Response.json({ error: "scheduler not configured" }, { status: 500 });
  }
  if (!isAuthorized(request.headers.get("authorization"), secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const db = createServiceClient();
  const now = new Date();
  const summary = { materialised: 0, sent: 0, failed: 0 };

  try {
    // -------------------------------------------------------------------------
    // Step 1: MATERIALISE today's recurring reminders, for every user.
    // -------------------------------------------------------------------------
    const [{ data: allSettings, error: sErr }, { data: items, error: iErr }] = await Promise.all([
      db.from("settings").select("user_id, timezone, morning_time, evening_time, review_dow, review_time"),
      // Only items that can produce a reminder: live bets (gate day) and parked items (review day).
      db.from("items").select("id, user_id, track, status, title, cycle_ends_on, review_on").in("status", ["live", "parked"]),
    ]);
    if (sErr) throw sErr;
    if (iErr) throw iErr;
    const settingsByUser = new Map((allSettings ?? []).map((s) => [s.user_id, s]));

    const wanted: NewNotification[] = [];
    for (const s of allSettings ?? []) {
      // One user's bad data must never stop everyone else's reminders.
      try {
        wanted.push(...buildDailyNotifications(s, items ?? [], now));
      } catch (err) {
        console.error(`[tick] materialise failed for user ${s.user_id}:`, err);
      }
    }
    if (wanted.length > 0) {
      // ignoreDuplicates = ON CONFLICT (user_id, dedupe_key) DO NOTHING.
      // .select() returns only the rows actually inserted, which is our count.
      const { data: inserted, error } = await db
        .from("notifications")
        .upsert(wanted, { onConflict: "user_id,dedupe_key", ignoreDuplicates: true })
        .select("id");
      if (error) throw error;
      summary.materialised = inserted?.length ?? 0;
    }

    // -------------------------------------------------------------------------
    // Step 2: CLAIM what's due. After this call, these rows are marked sent in
    // the database, and no other tick can claim them.
    // -------------------------------------------------------------------------
    const { data: claimed, error: cErr } = await db.rpc("claim_due_notifications", { p_limit: BATCH_SIZE });
    if (cErr) throw cErr;

    // Too late to be useful? (e.g. after downtime.) Record it and move on.
    const { fresh, stale } = partitionStale(claimed ?? [], now);
    if (stale.length > 0) {
      await db.from("notifications").update({ error: "stale, skipped" }).in("id", stale.map((r) => r.id));
    }

    // -------------------------------------------------------------------------
    // Step 3: SEND. First gather what we need to know, in a few queries.
    // -------------------------------------------------------------------------
    if (fresh.length > 0) {
      const userIds = [...new Set(fresh.map((r) => r.user_id))];
      const planIds = fresh.map((r) => planIdFromKey(r.dedupe_key)).filter((id): id is string => id !== null);

      const [{ data: subs }, { data: plans }] = await Promise.all([
        db.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", userIds),
        planIds.length > 0 ? db.from("plans").select("id, done_at").in("id", planIds) : Promise.resolve({ data: [] }),
      ]);
      const planDone = new Map((plans ?? []).map((p) => [p.id, p.done_at !== null]));
      const goneSubscriptions: string[] = [];

      await Promise.all(
        fresh.map(async (row) => {
          const settings = settingsByUser.get(row.user_id);

          // Has something changed since this row was created? (Plan done, review day moved.)
          const skip = skipReason(row, { settings, planDone: planDone.get(planIdFromKey(row.dedupe_key) ?? "") });
          if (skip) {
            await db.from("notifications").update({ error: skip }).eq("id", row.id);
            return;
          }

          // The morning message is written now, from today's plans, so a plan
          // made at 08:55 still makes the 09:00 message.
          let body = row.body;
          if (row.kind === "morning" && settings) {
            const { start, end } = dayBounds(localDate(new Date(row.fire_at), settings.timezone), settings.timezone);
            const { data: first } = await db
              .from("plans")
              .select("id, user_id, trigger_at, trigger_place, action")
              .eq("user_id", row.user_id)
              .is("done_at", null)
              .gte("trigger_at", start)
              .lt("trigger_at", end)
              .order("trigger_at")
              .limit(1)
              .maybeSingle();
            body = morningBody(first, settings.timezone);
            if (body !== row.body) await db.from("notifications").update({ body }).eq("id", row.id);
          }

          const targets = (subs ?? []).filter((s) => s.user_id === row.user_id);
          if (targets.length === 0) {
            summary.failed++;
            await db.from("notifications").update({ error: "no devices" }).eq("id", row.id);
            return;
          }

          // tag = dedupe key: on browsers that honour it, a repeat replaces instead of stacking.
          const outcomes = await sendPush(targets, { title: row.title, body, url: row.url, tag: row.dedupe_key });
          for (const o of outcomes) if (!o.ok && o.gone) goneSubscriptions.push(o.subscriptionId);

          if (outcomes.some((o) => o.ok)) {
            summary.sent++;
          } else {
            summary.failed++;
            const first = outcomes.find((o) => !o.ok);
            const message = first && !first.ok ? first.message : "unknown error";
            // Written on the row, visible in Settings. Not retried (ADR 0008: at most once).
            await db.from("notifications").update({ error: message.slice(0, 500) }).eq("id", row.id);
          }
        }),
      );

      // The push service said these devices are gone (404/410): forget them.
      if (goneSubscriptions.length > 0) {
        await db.from("push_subscriptions").delete().in("id", goneSubscriptions);
      }
    }

    // -------------------------------------------------------------------------
    // Step 4: PARTNER EMAIL (M4).
    // -------------------------------------------------------------------------
  } catch (err) {
    // A database error mid-tick. Anything claimed but not sent stays marked
    // sent (at most once, ADR 0008); the next tick carries on as normal.
    const message = err instanceof Error ? err.message : JSON.stringify(err);
    console.error(JSON.stringify({ ...summary, ms: Date.now() - startedMs, error: message }));
    return Response.json({ ...summary, error: "tick failed; see server logs" }, { status: 500 });
  }

  // One JSON line per run (spec §12): easy to read in Vercel's logs, easy to search.
  console.log(JSON.stringify({ ...summary, ms: Date.now() - startedMs }));
  return Response.json(summary);
}
