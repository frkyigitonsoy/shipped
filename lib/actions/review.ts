"use server";
/**
 * The weekly review wizard (spec §1.5, §9.5), one step per screen:
 *   1. last week's priority: "What did you do about it?" (any answer, even "nothing")
 *   2. shipped this week (read-only)
 *   3. evidence: what changed your mind?
 *   4. WOOP per live track: wish, outcome, obstacle, plan -> creates if-then plans
 *   5. decisions: promote, park, retire
 *   6. the ramp: level up or stay (v2 §8.3), saved to reviews and settings
 *   7. finish: the partner email (the copilot's draft, edited) and completed_at
 *
 * Every step saves as you go (one row per user per week, reviews.week_start =
 * that Monday), so leaving halfway loses nothing. Re-opening continues it.
 */
import { redirect } from "next/navigation";
import { z } from "zod";
import { dbFailure } from "@/lib/db-errors";
import { changePlan, checkPlanInput, insertPlan, type PlanInput } from "@/lib/plans";
import { refreshAll } from "@/lib/refresh";
import { loadActiveTracks } from "@/lib/tracks";
import { firstIssue, formToObject, localDateField, localTimeField, optionalText, requiredText } from "@/lib/schemas";
import { addDays, reviewWeekOf, type LocalDate } from "@/lib/time";
import { findViewer, type Viewer } from "@/lib/viewer";
import type { Json } from "@/lib/supabase/database.types";
import { fail, ok, type FormState } from "./result";

export type WoopEntry = { wish: string; outcome: string; obstacle: string; plan_id: string | null };
/** Keyed by track id (v1 used "cash"/"build"/"signal"; 0003_v2.sql re-keyed old reviews). */
export type Woop = Partial<Record<string, WoopEntry>>;

const REVIEW_STEPS = 7;

/**
 * The week being reviewed: the week this review is about (see reviewWeekOf:
 * a Sunday review covers the week ending today; a Monday review looks back),
 * or the one before it, for a review done late.
 */
function weekOf(viewer: Viewer, raw: string | undefined): LocalDate | null {
  const thisWeek = reviewWeekOf(viewer.today);
  if (!raw) return thisWeek;
  // Only this week or last week (for a review done a day late).
  return raw === thisWeek || raw === addDays(thisWeek, -7) ? raw : null;
}

const woopTrackSchema = z.object({
  wish: requiredText("Write the wish: what do you want from this track this week?", 300),
  outcome: requiredText("Write the best outcome: what would it look like if it went well?", 300),
  obstacle: requiredText("Name the main obstacle: what inside you is most likely to get in the way?", 300),
  plan_date: localDateField("Pick a day for the plan."),
  plan_time: localTimeField("Pick a time for the plan."),
  plan_place: optionalText(120),
  plan_action: requiredText("Write the plan's action: the exact first thing you'll do.", 300),
});

/**
 * The partner email as the owner edited it, kept on this week's review draft
 * (ai_drafts, kind "review"). The Sunday email uses it once the review is
 * completed; empty means the standard summary (lib/partner-email.ts).
 */
async function savePartnerEmail(viewer: Viewer, week: string, text: string | null) {
  const { data: review } = await viewer.supabase
    .from("reviews")
    .upsert({ user_id: viewer.userId, week_start: week }, { onConflict: "user_id,week_start" })
    .select("id")
    .single();
  if (!review) return fail("Couldn't save the review. Try again.");
  const { data: draft } = await viewer.supabase
    .from("ai_drafts")
    .select("id, content")
    .eq("kind", "review")
    .eq("ref_id", review.id)
    .is("dismissed_at", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (draft) {
    const content = { ...((draft.content as Record<string, Json> | null) ?? {}), partner_email_final: text };
    const { error } = await viewer.supabase.from("ai_drafts").update({ content }).eq("id", draft.id);
    return error ? dbFailure("savePartnerEmail", error) : ok(null);
  }
  if (!text) return ok(null);
  const { error } = await viewer.supabase
    .from("ai_drafts")
    .insert({ user_id: viewer.userId, kind: "review", ref_id: review.id, content: { week_start: week, partner_email_final: text } });
  return error ? dbFailure("savePartnerEmail", error) : ok(null);
}

export async function saveReviewStep(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail("You've been logged out. Log in again and retry. (Copy your text first.)");

  const fields = formToObject(form);
  const week = weekOf(viewer, fields.week_start);
  if (!week) return fail("That week can't be reviewed from here.");
  const step = Number(fields.step);
  if (!Number.isInteger(step) || step < 1 || step > REVIEW_STEPS) return fail("Unknown review step.");

  // Load (or start) this week's review row.
  const { data: existing } = await viewer.supabase.from("reviews").select("id, woop").eq("week_start", week).maybeSingle();
  type ReviewUpdate = {
    last_priority_note?: string;
    evidence?: string | null;
    woop?: Json;
    decisions?: string | null;
    ramp_decision?: "level_up" | "stay";
    completed_at?: string;
  };

  /** Write fields to this week's row, creating it on the first step saved. */
  const persist = async (update: ReviewUpdate) =>
    existing
      ? viewer.supabase.from("reviews").update(update).eq("id", existing.id)
      : viewer.supabase.from("reviews").upsert({ user_id: viewer.userId, week_start: week, ...update }, { onConflict: "user_id,week_start" });

  let update: ReviewUpdate = {};

  if (step === 1) {
    const note = requiredText("Write something, even \"nothing\". Any answer is fine.", 2000).safeParse(fields.last_priority_note);
    if (!note.success) return fail(firstIssue(note.error));
    update = { last_priority_note: note.data };
  } else if (step === 3) {
    const evidence = optionalText(2000).safeParse(fields.evidence);
    if (!evidence.success) return fail(firstIssue(evidence.error));
    update = { evidence: evidence.data ?? null };
  } else if (step === 4) {
    const woop: Woop = { ...((existing?.woop as Woop | null) ?? {}) };

    // Pass 1: check every track first, writing nothing. If Build's plan is too
    // vague, Cash's plan must not have been saved already: resubmitting would
    // then create it a second time (with a second reminder).
    const checked: { track: string; label: string; w: z.infer<typeof woopTrackSchema>; planInput: PlanInput }[] = [];
    for (const t of await loadActiveTracks(viewer)) {
      const track = t.id;
      const label = t.name;
      if (fields[`${track}_present`] !== "1") continue; // no live item in this track: nothing to plan
      const parsed = woopTrackSchema.safeParse({
        wish: fields[`${track}_wish`],
        outcome: fields[`${track}_outcome`],
        obstacle: fields[`${track}_obstacle`],
        plan_date: fields[`${track}_plan_date`],
        plan_time: fields[`${track}_plan_time`],
        plan_place: fields[`${track}_plan_place`],
        plan_action: fields[`${track}_plan_action`],
      });
      if (!parsed.success) return fail(`${label}: ${firstIssue(parsed.error)}`);
      const w = parsed.data;
      const planInput: PlanInput = {
        date: w.plan_date,
        time: w.plan_time,
        action: w.plan_action,
        trigger_place: w.plan_place ?? null,
        item_id: fields[`${track}_item_id`] || null,
      };
      const plan = checkPlanInput(viewer, planInput);
      if (!plan.ok) return fail(`${label} plan: ${plan.message}`);
      checked.push({ track, label, w, planInput });
    }

    // Pass 2: write. Re-saving this step edits a track's plan instead of adding
    // a second one. If a write fails halfway, save what was created so far, so a
    // retry finds those plan ids and edits them rather than duplicating them.
    for (const { track, label, w, planInput } of checked) {
      let planId = woop[track]?.plan_id ?? null;
      const result = planId ? await changePlan(viewer, planId, planInput) : await insertPlan(viewer, planInput);
      if (!result.ok) {
        await persist({ woop: woop as Json });
        return fail(`${label} plan: ${result.message}`);
      }
      if (!planId && "id" in result.data) planId = result.data.id;
      woop[track] = { wish: w.wish, outcome: w.outcome, obstacle: w.obstacle, plan_id: planId };
      // Record each new plan id straight away (see above).
      await persist({ woop: woop as Json });
    }
    update = { woop: woop as Json };
  } else if (step === 5) {
    const decisions = optionalText(2000).safeParse(fields.decisions);
    if (!decisions.success) return fail(firstIssue(decisions.error));
    update = { decisions: decisions.data ?? null };
  } else if (step === 6) {
    const decision = z.enum(["level_up", "stay"], { error: "Choose: level up, or stay." }).safeParse(fields.ramp_decision);
    if (!decision.success) return fail(firstIssue(decision.error));
    const { data: current } = await viewer.supabase.from("reviews").select("ramp_decision").eq("week_start", week).maybeSingle();
    const before = current?.ramp_decision ?? null;
    // Change the level only when the decision changes, so re-saving the step can't level up twice.
    const level = viewer.settings.ramp_level;
    let nextLevel = level;
    if (decision.data === "level_up" && before !== "level_up") nextLevel = Math.min(4, level + 1);
    if (decision.data === "stay" && before === "level_up") nextLevel = Math.max(1, level - 1);
    if (nextLevel !== level) {
      const { error: rErr } = await viewer.supabase
        .from("settings")
        .update({ ramp_level: nextLevel, ramp_start_date: viewer.today })
        .eq("user_id", viewer.userId);
      if (rErr) return dbFailure("saveReviewStep: ramp", rErr);
    }
    update = { ramp_decision: decision.data };
  } else if (step === 7) {
    const email = optionalText(3000).safeParse(fields.partner_email);
    if (!email.success) return fail(firstIssue(email.error));
    const saved = await savePartnerEmail(viewer, week, email.data ?? null);
    if (!saved.ok) return saved;
    update = { completed_at: viewer.now.toISOString() };
  }

  const { error } = await persist(update);
  if (error) return dbFailure("saveReviewStep", error);

  refreshAll();
  // redirect() works by throwing, so it stays outside any try/catch.
  redirect(step === REVIEW_STEPS ? `/review?week=${week}&done=1` : `/review?week=${week}&step=${step + 1}`);
}
