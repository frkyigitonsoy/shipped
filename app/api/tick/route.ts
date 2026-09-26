/**
 * POST /api/tick: the scheduler (spec §7.2). The heart of the system.
 *
 * pg_cron calls this every minute (supabase/cron.sql, ADR 0007). Each call
 * does the same steps, and every step is safe to repeat (ADR 0008):
 *
 *   1. MATERIALISE: make sure today's recurring reminders exist as rows.
 *   1½. COMPOSE (v2 §9.4): write AI text for the next few morning/plan/evening
 *      rows (lib/notify/tick.ts). Sending never waits for it.
 *      "Insert … on conflict do nothing": rows that already exist are ignored,
 *      so running this every minute creates each reminder exactly once.
 *   2. CLAIM: atomically take the due, unsent rows and stamp them sent, in
 *      one SQL statement (claim_due_notifications). Only rows *this* run claimed
 *      get sent, so two overlapping runs can never send the same one.
 *   3. SEND: push each claimed row to its owner's devices. Too-late rows (>2 h)
 *      are skipped, not sent. Failures are written on the row, not retried.
 *   4. PARTNER EMAIL: on review day from 21:00 local, once per week per user.
 *      Same trick as step 2: insert the week's partner_emails row first, and
 *      only the tick whose insert succeeded sends.
 *
 * This is the only code that uses the service-role key (spec rule 8): it acts
 * for every user, with no one logged in. The key never leaves the server.
 */
import { createHash, timingSafeEqual } from "node:crypto";
import { sendEmail } from "@/lib/email";
import { requireEnv } from "@/lib/env";
import { PARTNER_EMAIL_TIME, composePartnerEmail } from "@/lib/partner-email";
import { notificationText } from "@/lib/notify/compose";
import { composeDueNotifications } from "@/lib/notify/tick";
import { ensurePushConfigured, sendPush } from "@/lib/push";
import {
  blockIdFromKey,
  buildDailyNotifications,
  itemRefFromKey,
  morningBody,
  partitionStale,
  planIdFromKey,
  skipReason,
  timerSourceFromKey,
  type NewNotification,
  type ScheduleItem,
} from "@/lib/schedule";
import { createServiceClient } from "@/lib/supabase/service";
import { dayBounds, localDate, localDayOfWeek, localTime, reviewWeekOf } from "@/lib/time";

export const runtime = "nodejs"; // web-push needs Node's crypto (not the Edge runtime)
export const maxDuration = 60; // seconds; a normal tick takes well under one
export const dynamic = "force-dynamic"; // never cache: every call must do the work

/** Pending capture proposals expire after this long (v2 §6.4). */
const PROPOSAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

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

  // First: is this really pg_cron? A stranger gets 401 and learns nothing else,
  // not even whether the rest of the scheduler is configured.
  const secret = process.env.TICK_SECRET;
  if (!secret || !isAuthorized(request.headers.get("authorization"), secret)) {
    if (!secret) console.error("[tick] TICK_SECRET is not set; every call is refused.");
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }
  // Then: is everything else the scheduler needs in place?
  try {
    requireEnv(["SUPABASE_SERVICE_ROLE_KEY", "NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"], "The scheduler");
    // Present isn't enough: a swapped or mangled VAPID key only fails when used.
    // Check it now, before anything is claimed, so a bad key can't turn claimed
    // reminders into lost ones. They simply wait until the key is fixed.
    ensurePushConfigured();
  } catch (err) {
    console.error(String(err)); // names the missing variables in the server log
    return Response.json({ error: "scheduler not configured" }, { status: 500 });
  }

  const db = createServiceClient();
  const now = new Date();
  const summary = { materialised: 0, sent: 0, failed: 0, composed: 0 };

  try {
    // -------------------------------------------------------------------------
    // Step 1: MATERIALISE today's recurring reminders, for every user.
    // -------------------------------------------------------------------------
    const [{ data: allSettings, error: sErr }, { data: itemRows, error: iErr }] = await Promise.all([
      db
        .from("settings")
        .select("user_id, timezone, morning_time, evening_time, review_dow, review_time, partner_email, display_name, ramp_level, ai_notifications, notification_language"),
      // Only items that can produce a reminder: live bets (gate day) and parked items (review day).
      // Whether an item is a bet comes from its track row (v2: tracks are data).
      db.from("items").select("id, user_id, status, title, cycle_ends_on, review_on, tracks(runs_bets)").in("status", ["live", "parked"]),
    ]);
    if (sErr) throw sErr;
    if (iErr) throw iErr;
    const items: ScheduleItem[] = (itemRows ?? []).map(({ tracks, ...i }) => ({ ...i, runs_bets: tracks?.runs_bets ?? false }));
    const settingsByUser = new Map((allSettings ?? []).map((s) => [s.user_id, s]));

    const wanted: NewNotification[] = [];
    for (const s of allSettings ?? []) {
      // One user's bad data must never stop everyone else's reminders.
      try {
        wanted.push(...buildDailyNotifications(s, items, now));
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
    // Step 1½: COMPOSE AI wording for what's due in the next 10 minutes.
    // Failures only mean the template goes out; they never stop the tick.
    // -------------------------------------------------------------------------
    try {
      const composed = await composeDueNotifications(db, settingsByUser, now, startedMs);
      summary.composed = composed.composed;
    } catch (err) {
      console.error("[tick] compose step failed:", err);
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
      // A 10-minute timer belongs to a stuck session or to a plan ("Start 10 minutes").
      const timerIds = fresh.map((r) => timerSourceFromKey(r.dedupe_key)).filter((id): id is string => id !== null);
      const planLikeIds = [...new Set([...planIds, ...timerIds])];
      const blockIds = fresh.map((r) => blockIdFromKey(r.dedupe_key)).filter((id): id is string => id !== null);
      const itemsById = new Map(items.map((i) => [i.id, i]));

      const [subsRes, plansRes, stuckRes, blocksRes] = await Promise.all([
        db.from("push_subscriptions").select("id, user_id, endpoint, p256dh, auth").in("user_id", userIds),
        planLikeIds.length > 0 ? db.from("plans").select("id, done_at").in("id", planLikeIds) : Promise.resolve({ data: [], error: null }),
        timerIds.length > 0 ? db.from("stuck_events").select("id, finished").in("id", timerIds) : Promise.resolve({ data: [], error: null }),
        blockIds.length > 0 ? db.from("blocks").select("id, ended_at").in("id", blockIds) : Promise.resolve({ data: [], error: null }),
      ]);
      const lookupError = subsRes.error ?? plansRes.error ?? stuckRes.error ?? blocksRes.error;
      if (lookupError) {
        // These rows are already claimed. Record the real cause instead of
        // guessing ("no devices", or sending a reminder for a finished plan).
        summary.failed += fresh.length;
        await db.from("notifications").update({ error: `db: ${lookupError.message}`.slice(0, 500) }).in("id", fresh.map((r) => r.id));
        throw lookupError;
      }
      const subs = subsRes.data ?? [];
      const planDone = new Map((plansRes.data ?? []).map((p) => [p.id, p.done_at !== null]));
      const stuckClosed = new Map((stuckRes.data ?? []).map((e) => [e.id, e.finished !== null]));
      const blockEnded = new Map((blocksRes.data ?? []).map((b) => [b.id, b.ended_at !== null]));
      const goneSubscriptions: string[] = [];

      await Promise.all(
        fresh.map(async (row) => {
          const settings = settingsByUser.get(row.user_id);
          const timerSource = timerSourceFromKey(row.dedupe_key) ?? "";

          // Has something changed since this row was created? A plan marked done,
          // a timer stopped, a gate already decided, a parked item already handled,
          // the review day moved.
          const skip = skipReason(row, {
            settings,
            planDone: planDone.get(planIdFromKey(row.dedupe_key) ?? ""),
            timerClosed: stuckClosed.get(timerSource) ?? planDone.get(timerSource) ?? false,
            blockEnded: blockEnded.get(blockIdFromKey(row.dedupe_key) ?? "") ?? false,
            item: itemsById.get(itemRefFromKey(row.dedupe_key)?.itemId ?? "") ?? null,
          });
          if (skip) {
            await db.from("notifications").update({ error: skip }).eq("id", row.id);
            return;
          }

          // v2 §9: AI text if it was composed in time and passed every check;
          // "skipped" (the evening log already has tomorrow's first step) sends nothing.
          // Switched off after composing? Then the template, as if never composed.
          const text = notificationText(settings?.ai_notifications === false ? { ...row, ai_status: null } : row);
          if (!text.send) {
            await db.from("notifications").update({ error: "skipped: the log already has tomorrow's first step" }).eq("id", row.id);
            return;
          }

          // The morning template is written now, from today's plans, so a plan
          // made at 08:55 still makes the 09:00 message.
          let body = text.body;
          if (row.kind === "morning" && settings) {
            const { start, end } = dayBounds(localDate(new Date(row.fire_at), settings.timezone), settings.timezone);
            const { data: first, error: mErr } = await db
              .from("plans")
              .select("id, user_id, trigger_at, trigger_place, action")
              .eq("user_id", row.user_id)
              .is("done_at", null)
              .gte("trigger_at", start)
              .lt("trigger_at", end)
              .order("trigger_at")
              .limit(1)
              .maybeSingle();
            if (mErr) {
              // Don't guess "No plan for today": missing one message beats a wrong one.
              summary.failed++;
              await db.from("notifications").update({ error: `db: ${mErr.message}`.slice(0, 500) }).eq("id", row.id);
              return;
            }
            // The first plan fires this same minute? Its own push says the same sentence.
            if (first && Math.abs(new Date(first.trigger_at).getTime() - new Date(row.fire_at).getTime()) < 60_000) {
              await db.from("notifications").update({ error: "skipped: the first plan's own reminder fires now" }).eq("id", row.id);
              return;
            }
            if (!text.ai) {
              body = morningBody(first, settings.timezone);
              if (body !== row.body) await db.from("notifications").update({ body }).eq("id", row.id);
            }
          }

          const targets = subs.filter((s) => s.user_id === row.user_id);
          if (targets.length === 0) {
            summary.failed++;
            await db.from("notifications").update({ error: "no devices" }).eq("id", row.id);
            return;
          }

          // tag = dedupe key: on browsers that honour it, a repeat replaces instead of stacking.
          let outcomes;
          try {
            outcomes = await sendPush(targets, { title: text.title, body, url: text.url, tag: row.dedupe_key });
          } catch (err) {
            // Never leave a claimed row looking "sent" without saying why.
            summary.failed++;
            await db.from("notifications").update({ error: String(err instanceof Error ? err.message : err).slice(0, 500) }).eq("id", row.id);
            return;
          }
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
    // Step 4: PARTNER EMAIL. On review day at 21:00 local or later, whether or
    // not the review was done (spec §1.7), once per week.
    // -------------------------------------------------------------------------
    for (const s of allSettings ?? []) {
      if (!s.partner_email) continue;
      if (localDayOfWeek(now, s.timezone) !== s.review_dow) continue;
      if (localTime(now, s.timezone) < PARTNER_EMAIL_TIME) continue;
      const weekStart = reviewWeekOf(localDate(now, s.timezone));

      try {
        // Claim this week: the primary key (user_id, week_start) lets exactly one
        // insert succeed. Every later tick this evening finds the row and moves on.
        const { data: claimed, error: claimErr } = await db
          .from("partner_emails")
          .upsert({ user_id: s.user_id, week_start: weekStart }, { onConflict: "user_id,week_start", ignoreDuplicates: true })
          .select("user_id");
        if (claimErr) throw claimErr;
        if (!claimed || claimed.length === 0) continue; // already sent (or being sent) this week

        const email = await composePartnerEmail(db, s, weekStart);
        // The idempotency key is a second guard: Resend sends each key only once per 24 h.
        const result = await sendEmail(s.partner_email, email.subject, email.text, `partner-email/${s.user_id}/${weekStart}`);
        if (result.ok) {
          console.log(JSON.stringify({ partner_email: "sent", week: weekStart }));
        } else if (result.retryable) {
          // A temporary problem: release the claim so the next tick tries again
          // (until midnight, when it stops being review day).
          await db.from("partner_emails").delete().eq("user_id", s.user_id).eq("week_start", weekStart);
          console.error(JSON.stringify({ partner_email: "retry", week: weekStart, error: result.message }));
        } else {
          // It would fail again as is (bad address, unverified sender): record why, don't retry.
          await db.from("partner_emails").update({ error: result.message.slice(0, 500) }).eq("user_id", s.user_id).eq("week_start", weekStart);
          console.error(JSON.stringify({ partner_email: "failed", week: weekStart, error: result.message }));
        }
      } catch (err) {
        console.error(`[tick] partner email failed for user ${s.user_id}:`, err);
      }
    }

    // -------------------------------------------------------------------------
    // Step 5: capture suggestions nobody answered for 7 days quietly expire.
    // -------------------------------------------------------------------------
    const { error: expErr } = await db
      .from("proposals")
      .update({ status: "expired", resolved_at: now.toISOString() })
      .eq("status", "pending")
      .lt("created_at", new Date(now.getTime() - PROPOSAL_TTL_MS).toISOString());
    if (expErr) console.error("[tick] expiring proposals failed:", expErr.message);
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
