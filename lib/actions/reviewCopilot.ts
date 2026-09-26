"use server";
/**
 * The weekly review copilot (v2 §8.2–8.3): a draft of the week from computed
 * facts. It writes only an ai_drafts row; the owner edits or discards every
 * part, and the partner email uses the edited text only when the review is
 * completed.
 */
import { callClaude, TIMEOUTS } from "@/lib/ai/client";
import { SMART } from "@/lib/ai/models";
import { REVIEW_SYSTEM, reviewOutputSchema } from "@/lib/ai/prompts/review";
import { dbFailure } from "@/lib/db-errors";
import { refreshAll } from "@/lib/refresh";
import { checkReviewDraft, patternsAllowed, type CheckedDraft } from "@/lib/review/copilot";
import { loadWeekStats, type WeekStats } from "@/lib/review/stats";
import { planSentence } from "@/lib/schedule";
import { formToObject, uuidField } from "@/lib/schemas";
import type { Json } from "@/lib/supabase/database.types";
import { addDays, formatInstant, reviewWeekOf, zonedToUtc } from "@/lib/time";
import { findViewer, type Viewer } from "@/lib/viewer";
import { fail, ok, type ActionResult, type FormState } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

export type ReviewDraft = CheckedDraft & { id: string; week_start: string; data_days: number; partner_email_final?: string | null };

/** This week's review or last week's (for a review done a day late), as in lib/actions/review.ts. */
function validWeek(viewer: Viewer, week: string): string | null {
  const thisWeek = reviewWeekOf(viewer.today);
  return week === thisWeek || week === addDays(thisWeek, -7) ? week : null;
}

async function reviewId(viewer: Viewer, week: string): Promise<string | null> {
  const { data } = await viewer.supabase
    .from("reviews")
    .upsert({ user_id: viewer.userId, week_start: week }, { onConflict: "user_id,week_start", ignoreDuplicates: false })
    .select("id")
    .single();
  return data?.id ?? null;
}

export async function draftReview(week: string): Promise<ActionResult<{ draft: ReviewDraft; stats: WeekStats } | { fallback: string; stats: WeekStats | null }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const w = validWeek(viewer, week);
  if (!w) return fail("That week can't be reviewed from here.");
  const deadlineAt = Date.now() + 55_000; // the review page allows 60 s
  const id = await reviewId(viewer, w);
  if (!id) return fail("Couldn't open this week's review. Try again.");

  const tz = viewer.tz;
  const stats = await loadWeekStats(viewer.supabase, { userId: viewer.userId, tz, rampLevel: viewer.settings.ramp_level, today: viewer.today }, w);
  const nextFrom = zonedToUtc(addDays(w, 7), "00:00", tz).toISOString();
  const nextTo = zonedToUtc(addDays(w, 14), "00:00", tz).toISOString();
  const [{ data: log }, { data: nextPlans }] = await Promise.all([
    viewer.supabase.from("log_entries").select("entry_date, moved_forward, learned").gte("entry_date", w).lt("entry_date", addDays(w, 7)).order("entry_date"),
    viewer.supabase.from("plans").select("id, trigger_at, trigger_place, action").gte("trigger_at", nextFrom).lt("trigger_at", nextTo).order("trigger_at"),
  ]);

  const allowPatterns = patternsAllowed(stats);
  const entries = (log ?? []).map((e) => ({ day: formatInstant(zonedToUtc(e.entry_date, "12:00", tz), tz, "EEE"), moved_forward: e.moved_forward, learned: e.learned }));
  const plans = (nextPlans ?? []).map((p) => ({ id: p.id, when: formatInstant(p.trigger_at, tz, "EEE HH:mm"), plan: planSentence(p, tz) }));
  const input = {
    week: { from: w, to: addDays(w, 6) },
    patterns_allowed: allowPatterns,
    stats: Object.entries(stats.keys).map(([key, value]) => ({ key, value, label: stats.labels[key] })),
    ramp: stats.ramp,
    log_entries: entries,
    next_week_plans: plans,
  };
  const texts = [...entries.flatMap((e) => [e.moved_forward, e.learned ?? ""]), ...plans.map((p) => `${p.when} ${p.plan}`), w, addDays(w, 6)];
  const planIds = plans.map((p) => p.id);

  const result = await callClaude(
    { db: viewer.supabase, userId: viewer.userId, tz, now: viewer.now },
    {
      feature: "review",
      model: SMART,
      system: REVIEW_SYSTEM,
      prompt: JSON.stringify(input),
      schema: reviewOutputSchema,
      timeoutMs: TIMEOUTS.smart,
      maxTokens: 6_000,
      deadlineAt,
      validate: (out) => {
        const checked = checkReviewDraft(out, stats, { texts, planIds });
        return checked.ok ? null : checked.reason;
      },
    },
  );
  if (!result.ok) {
    return ok({
      fallback: result.reason === "off" || result.reason === "budget" ? result.message : "Couldn't draft the week this time. The review works as before.",
      stats,
    });
  }
  const checked = checkReviewDraft(result.data, stats, { texts, planIds });
  if (!checked.ok) return ok({ fallback: "Couldn't draft the week this time. The review works as before.", stats });

  const content = { ...checked.draft, week_start: w, data_days: stats.data_days };
  const { data: row, error } = await viewer.supabase
    .from("ai_drafts")
    .insert({ user_id: viewer.userId, kind: "review", ref_id: id, content: content as unknown as Json })
    .select("id")
    .single();
  if (error) return dbFailure("draftReview", error);
  refreshAll();
  return ok({ draft: { ...content, id: row.id }, stats });
}

/** Save the owner's edits to the draft (summary, ramp note; removed patterns and challenges). */
export async function saveReviewDraft(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const fields = formToObject(form);
  const id = uuidField.safeParse(fields.id);
  if (!id.success) return fail("That draft doesn't exist.");
  const { data: row } = await viewer.supabase.from("ai_drafts").select("content").eq("id", id.data).eq("kind", "review").maybeSingle();
  if (!row) return fail("That draft doesn't exist.");
  const content = row.content as unknown as ReviewDraft;
  const keepPatterns = new Set(form.getAll("keep_pattern").map(String));
  const keepChallenges = new Set(form.getAll("keep_challenge").map(String));
  const next = {
    ...content,
    summary: (fields.summary ?? content.summary).slice(0, 2000),
    ramp_note: (fields.ramp_note ?? content.ramp_note).slice(0, 500),
    patterns: content.patterns.filter((_, i) => keepPatterns.has(String(i))),
    plan_challenges: content.plan_challenges.filter((_, i) => keepChallenges.has(String(i))),
  };
  const { error } = await viewer.supabase.from("ai_drafts").update({ content: next as unknown as Json }).eq("id", id.data);
  if (error) return dbFailure("saveReviewDraft", error);
  refreshAll();
  return ok(null);
}

export async function discardReviewDraft(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const id = uuidField.safeParse(formToObject(form).id);
  if (!id.success) return fail("That draft doesn't exist.");
  const { error } = await viewer.supabase.from("ai_drafts").update({ dismissed_at: viewer.now.toISOString() }).eq("id", id.data).eq("kind", "review");
  if (error) return dbFailure("discardReviewDraft", error);
  refreshAll();
  return ok(null);
}
