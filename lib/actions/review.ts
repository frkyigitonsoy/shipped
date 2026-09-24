"use server";
/**
 * The weekly review wizard (spec §1.5, §9.5), one step per screen:
 *   1. last week's priority: "What did you do about it?" (any answer, even "nothing")
 *   2. shipped this week (read-only)
 *   3. evidence: what changed your mind?
 *   4. WOOP per live track: wish, outcome, obstacle, plan -> creates if-then plans
 *   5. decisions: promote, park, retire
 *   6. done: completed_at is stamped
 *
 * Every step saves as you go (one row per user per week, reviews.week_start =
 * that Monday), so leaving halfway loses nothing. Re-opening continues it.
 */
import { redirect } from "next/navigation";
import { z } from "zod";
import { dbFailure } from "@/lib/db-errors";
import { changePlan, insertPlan } from "@/lib/plans";
import { refreshAll } from "@/lib/refresh";
import { TRACK_LABELS, TRACKS, type Track } from "@/lib/rules";
import { firstIssue, formToObject, localDateField, localTimeField, optionalText, requiredText } from "@/lib/schemas";
import { addDays, mondayOf, type LocalDate } from "@/lib/time";
import { findViewer, type Viewer } from "@/lib/viewer";
import type { Json } from "@/lib/supabase/database.types";
import { fail, type FormState } from "./result";

export type WoopEntry = { wish: string; outcome: string; obstacle: string; plan_id: string | null };
export type Woop = Partial<Record<Track, WoopEntry>>;

const REVIEW_STEPS = 6;

/** The week being reviewed: this week's Monday, or a recent Monday given in the form. */
function weekOf(viewer: Viewer, raw: string | undefined): LocalDate | null {
  const thisWeek = mondayOf(viewer.today);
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
  let update: { last_priority_note?: string; evidence?: string | null; woop?: Json; decisions?: string | null; completed_at?: string } = {};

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
    for (const track of TRACKS) {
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
      if (!parsed.success) return fail(`${TRACK_LABELS[track]}: ${firstIssue(parsed.error)}`);
      const w = parsed.data;
      const planInput = {
        date: w.plan_date,
        time: w.plan_time,
        action: w.plan_action,
        trigger_place: w.plan_place ?? null,
        item_id: fields[`${track}_item_id`] || null,
      };
      // Going back and re-saving this step edits the plan instead of adding a second one.
      let planId = woop[track]?.plan_id ?? null;
      if (planId) {
        const changed = await changePlan(viewer, planId, planInput);
        if (!changed.ok) return fail(`${TRACK_LABELS[track]} plan: ${changed.message}`);
      } else {
        const created = await insertPlan(viewer, planInput);
        if (!created.ok) return fail(`${TRACK_LABELS[track]} plan: ${created.message}`);
        planId = created.data.id;
      }
      woop[track] = { wish: w.wish, outcome: w.outcome, obstacle: w.obstacle, plan_id: planId };
    }
    update = { woop: woop as Json };
  } else if (step === 5) {
    const decisions = optionalText(2000).safeParse(fields.decisions);
    if (!decisions.success) return fail(firstIssue(decisions.error));
    update = { decisions: decisions.data ?? null };
  } else if (step === 6) {
    update = { completed_at: viewer.now.toISOString() };
  }

  if (existing) {
    const { error } = await viewer.supabase.from("reviews").update(update).eq("id", existing.id);
    if (error) return dbFailure("saveReviewStep", error);
  } else {
    const { error } = await viewer.supabase.from("reviews").insert({ user_id: viewer.userId, week_start: week, ...update });
    if (error) return dbFailure("saveReviewStep", error);
  }

  refreshAll();
  // redirect() works by throwing, so it stays outside any try/catch.
  redirect(step === REVIEW_STEPS ? `/review?week=${week}&done=1` : `/review?week=${week}&step=${step + 1}`);
}
