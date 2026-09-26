"use server";
/**
 * Coaching (v2 §7): the stuck coach, "Help me split this", "How should I
 * proceed?" and the plan check. Each returns a suggestion or a fallback;
 * none writes anything without a tap (principle 1), and each degrades to the
 * v1 flow when AI is off, over budget or failing (principle 4).
 */
import { z } from "zod";
import { callClaude, TIMEOUTS, type AiContext } from "@/lib/ai/client";
import { FAST, SMART } from "@/lib/ai/models";
import { BREAKDOWN_SYSTEM, breakdownOutputSchema } from "@/lib/ai/prompts/breakdown";
import { PLAN_CHECK_SYSTEM, planCheckOutputSchema } from "@/lib/ai/prompts/plancheck";
import { PROCEED_SYSTEM, proceedOutputSchema, type ProceedOutput } from "@/lib/ai/prompts/proceed";
import { STUCK_SYSTEM, stuckOutputSchema } from "@/lib/ai/prompts/stuck";
import {
  adviceFrom,
  checkBreakdown,
  checkPlanCheck,
  checkProceed,
  checkStuck,
  splitOutcome,
  stuckRoute,
  type PlanAdvice,
  type StuckRoute,
} from "@/lib/coach/checks";
import { soundsLikeDistress } from "@/lib/coach/distress";
import { dbFailure } from "@/lib/db-errors";
import { refreshAll } from "@/lib/refresh";
import { FEELINGS, firstIssue, formToObject, stepTextField, uuidField } from "@/lib/schemas";
import { appendSteps } from "@/lib/steps";
import type { Json } from "@/lib/supabase/database.types";
import { addDays, daysBetween, formatInstant } from "@/lib/time";
import { findViewer, type Viewer } from "@/lib/viewer";
import { fail, ok, type ActionResult, type FormState } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

const aiCtx = (v: Viewer): AiContext => ({ db: v.supabase, userId: v.userId, tz: v.tz, now: v.now });

async function itemFacts(viewer: Viewer, itemId: string) {
  const { data: item } = await viewer.supabase
    .from("items")
    .select("id, title, why, status, gates, cycle_ends_on, tracks(name, runs_bets)")
    .eq("id", itemId)
    .maybeSingle();
  if (!item) return null;
  const { data: steps } = await viewer.supabase.from("steps").select("id, text, done_at").eq("item_id", itemId).order("position");
  return { item, steps: steps ?? [] };
}

// ---------------------------------------------------------------------------
// 7.1 The stuck coach
// ---------------------------------------------------------------------------

/** coach: three options; distress: the warm note, no options; fallback: the v1 flow. */
export type CoachResult = StuckRoute;

const coachInput = z.object({
  feeling: z.enum(FEELINGS),
  item_id: uuidField.nullable(),
  other: z.string().trim().max(300).nullable(),
  note: z.string().trim().max(500).nullable(),
});

export async function coachStuck(input: z.input<typeof coachInput>): Promise<ActionResult<CoachResult>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const parsed = coachInput.safeParse(input);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { feeling, item_id, other, note } = parsed.data;

  // The keyword check runs first, and wins even if the model would miss it.
  const keywordDistress = soundsLikeDistress(note, other);
  if (keywordDistress) return ok(stuckRoute(true, null));

  const facts = item_id ? await itemFacts(viewer, item_id) : null;
  const prompt = JSON.stringify({
    feeling,
    item: facts
      ? {
          title: facts.item.title,
          why: facts.item.why,
          track: facts.item.tracks?.name ?? null,
          open_steps: facts.steps.filter((s) => !s.done_at).slice(0, 5).map((s) => s.text),
        }
      : { something_else: other },
    his_words: note || null,
  });
  const result = await callClaude(aiCtx(viewer), {
    feature: "stuck",
    model: FAST,
    system: STUCK_SYSTEM,
    prompt,
    schema: stuckOutputSchema,
    timeoutMs: TIMEOUTS.fast,
    maxTokens: 800,
    temperature: 0.4,
    validate: checkStuck,
  });
  return ok(stuckRoute(false, result));
}

// ---------------------------------------------------------------------------
// 7.2 Break it down
// ---------------------------------------------------------------------------

export async function splitItem(itemId: string): Promise<ActionResult<{ steps: string[] } | { fallback: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const id = uuidField.safeParse(itemId);
  if (!id.success) return fail("That item doesn't exist.");
  const facts = await itemFacts(viewer, id.data);
  if (!facts) return fail("That item doesn't exist.");

  const existing = facts.steps.map((s) => s.text);
  const result = await callClaude(aiCtx(viewer), {
    feature: "breakdown",
    model: FAST,
    system: BREAKDOWN_SYSTEM,
    prompt: JSON.stringify({
      item: { title: facts.item.title, why: facts.item.why, track: facts.item.tracks?.name ?? null, gates: facts.item.gates },
      existing_steps: existing,
    }),
    schema: breakdownOutputSchema,
    timeoutMs: TIMEOUTS.fast,
    maxTokens: 800,
    temperature: 0,
    validate: (out) => checkBreakdown(out, existing),
  });
  return ok(splitOutcome(result));
}

/** Save the (edited) split: the owner's tap, through the normal step path. */
export async function saveSplit(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const fields = formToObject(form);
  const itemId = uuidField.safeParse(fields.item_id);
  if (!itemId.success) return fail("That item doesn't exist.");
  const steps = form.getAll("step").filter((v): v is string => typeof v === "string" && v.trim() !== "");
  for (const s of steps) {
    const p = stepTextField.safeParse(s);
    if (!p.success) return fail(firstIssue(p.error));
  }
  const result = await appendSteps(viewer, itemId.data, steps, "ai");
  if (!result.ok) return result;
  refreshAll();
  return ok(null);
}

// ---------------------------------------------------------------------------
// 7.3 How should I proceed?
// ---------------------------------------------------------------------------

export type ProceedDraft = ProceedOutput & { id: string; created_at: string };

export async function proceedItem(itemId: string): Promise<ActionResult<{ draft: ProceedDraft } | { fallback: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const id = uuidField.safeParse(itemId);
  if (!id.success) return fail("That item doesn't exist.");
  const facts = await itemFacts(viewer, id.data);
  if (!facts) return fail("That item doesn't exist.");

  const deadlineAt = Date.now() + 55_000; // the item page allows 60 s
  const since = addDays(viewer.today, -13);
  const [{ data: log }, { data: stuck }] = await Promise.all([
    viewer.supabase.from("log_entries").select("entry_date, moved_forward, learned").eq("item_id", id.data).gte("entry_date", since).order("entry_date"),
    viewer.supabase
      .from("stuck_events")
      .select("started_at, feeling, tiny_step, finished")
      .eq("item_id", id.data)
      .gte("started_at", new Date(viewer.now.getTime() - 14 * 86_400_000).toISOString())
      .order("started_at"),
  ]);
  const bets = facts.item.tracks?.runs_bets ?? false;
  const input = {
    item: { title: facts.item.title, why: facts.item.why, status: facts.item.status },
    track: { name: facts.item.tracks?.name ?? null, runs_bets: bets, gates: bets ? facts.item.gates : null },
    days_left_in_cycle: bets && facts.item.cycle_ends_on ? daysBetween(viewer.today, facts.item.cycle_ends_on) : null,
    steps: facts.steps.map((s) => ({ text: s.text, done: Boolean(s.done_at) })),
    log_last_14_days: (log ?? []).map((e) => ({ date: e.entry_date, moved_forward: e.moved_forward, learned: e.learned })),
    stuck_last_14_days: (stuck ?? []).map((e) => ({
      when: formatInstant(e.started_at, viewer.tz, "EEE d MMM HH:mm"),
      feeling: e.feeling,
      tiny_step: e.tiny_step,
      finished: e.finished,
    })),
  };
  const result = await callClaude(aiCtx(viewer), {
    feature: "proceed",
    model: SMART,
    system: PROCEED_SYSTEM,
    prompt: JSON.stringify(input),
    schema: proceedOutputSchema,
    timeoutMs: TIMEOUTS.smart,
    maxTokens: 4_000,
    validate: checkProceed,
    deadlineAt,
  });
  if (!result.ok) return ok({ fallback: result.reason === "off" || result.reason === "budget" ? result.message : "Couldn't think it through this time. Try again later." });

  const { data: draft, error } = await viewer.supabase
    .from("ai_drafts")
    .insert({ user_id: viewer.userId, kind: "proceed", ref_id: id.data, content: result.data as unknown as Json })
    .select("id, created_at")
    .single();
  if (error) return dbFailure("proceedItem", error);
  return ok({ draft: { ...result.data, id: draft.id, created_at: draft.created_at } });
}

export async function dismissDraft(_prev: FormState, form: FormData): Promise<FormState> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const id = uuidField.safeParse(formToObject(form).id);
  if (!id.success) return fail("That draft doesn't exist.");
  const { error } = await viewer.supabase.from("ai_drafts").update({ dismissed_at: viewer.now.toISOString() }).eq("id", id.data);
  if (error) return dbFailure("dismissDraft", error);
  refreshAll();
  return ok(null);
}

// ---------------------------------------------------------------------------
// 7.4 Plan check: advice only, never blocks saving
// ---------------------------------------------------------------------------


export async function checkPlanWording(input: { action: string; when?: string; place?: string | null }): Promise<PlanAdvice> {
  // Any problem at all (logged out, AI off, over budget, slow, odd output) -> "fine", and the plan saves.
  try {
    const viewer = await findViewer();
    if (!viewer || typeof input?.action !== "string" || input.action.trim().length < 3) return { ok: true };
    const result = await callClaude(aiCtx(viewer), {
      feature: "plan_check",
      model: FAST,
      system: PLAN_CHECK_SYSTEM,
      prompt: JSON.stringify({ when: input.when ?? null, place: input.place ?? null, action: input.action.slice(0, 300) }),
      schema: planCheckOutputSchema,
      // The form waits at most 6 s, and the save can't start until this returns
      // (Next runs server actions one at a time): so 5 s, and no retry.
      timeoutMs: 5_000,
      retryInvalid: false,
      maxTokens: 300,
      temperature: 0,
      validate: checkPlanCheck,
    });
    return adviceFrom(result.ok ? result.data : null);
  } catch (err) {
    console.error("[coach] plan check:", err);
    return { ok: true };
  }
}
