/**
 * Checking the model's capture proposals in code (v2 §6.3 "do not trust the model").
 *
 * Pure: no database, no clock (both are passed in). Tested in tests/capture.test.ts.
 *   - the quote must really be in the transcript (case, whitespace and
 *     punctuation don't matter);
 *   - every id must be one the context pack showed the model;
 *   - local plan times become UTC in the owner's zone; past plans are dropped;
 *   - each payload must pass the same zod schema the manual form uses;
 *   - at most 12 survive.
 */
import type { KnownIds } from "@/lib/ai/context";
import type { RawProposal } from "@/lib/ai/prompts/capture";
import {
  logEntrySchema,
  newItemSchema,
  newStepSchema,
  newTrackSchema,
  parkSchema,
  planIdSchema,
  planSchema,
  stepIdSchema,
} from "@/lib/schemas";
import { isLocalDate, isLocalTime, zonedToUtc } from "@/lib/time";

export const MAX_PROPOSALS = 12;
/** A plan a minute in the past still counts as "now". */
const PAST_GRACE_MS = 60_000;

export type ProposalKind = RawProposal["kind"];

/** A checked proposal, ready to store. Payloads are normalised (plans carry UTC too). */
export type CheckedProposal = { kind: ProposalKind; quote: string; payload: Record<string, unknown> };

/**
 * Lower-case, accents dropped (ş→s, ö→o…; ı, İ and I all become i), punctuation
 * to spaces, whitespace collapsed. The same function runs on both sides, so a
 * quote copied with or without Turkish accents still matches its transcript.
 */
export function normaliseForQuote(text: string): string {
  return text
    .replace(/[İIı]/g, "i")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[\p{P}\p{S}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function quoteIsInTranscript(quote: string, transcript: string): boolean {
  const q = normaliseForQuote(quote);
  return q.length >= 2 && normaliseForQuote(transcript).includes(q);
}

/** "2026-09-27T09:00" -> the UTC instant, or null if malformed. */
export function localToUtc(local: string, tz: string): Date | null {
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(?::\d{2})?$/.exec(local.trim());
  if (!m || !isLocalDate(m[1]!) || !isLocalTime(m[2]!)) return null;
  try {
    return zonedToUtc(m[1]!, m[2]!, tz);
  } catch {
    return null;
  }
}

const blank = (v: string | null | undefined) => (v == null || v.trim() === "" ? undefined : v);

function checkOne(p: RawProposal, known: KnownIds, now: Date, tz: string): CheckedProposal | null {
  switch (p.kind) {
    case "log_entry": {
      const item = blank(p.payload.item_id);
      if (item && !known.items.has(item)) return null;
      const parsed = logEntrySchema.safeParse({
        moved_forward: p.payload.moved_forward,
        learned: blank(p.payload.learned),
        first_step: blank(p.payload.first_step),
        item_id: item,
      });
      return parsed.success ? { kind: p.kind, quote: p.quote, payload: { ...parsed.data } } : null;
    }
    case "create_item": {
      if (!known.tracks.has(p.payload.track_id)) return null;
      const parsed = newItemSchema
        .pick({ track_id: true, title: true, why: true })
        .safeParse({ track_id: p.payload.track_id, title: p.payload.title, why: blank(p.payload.why) });
      return parsed.success ? { kind: p.kind, quote: p.quote, payload: { ...parsed.data } } : null;
    }
    case "add_step": {
      if (!known.items.has(p.payload.item_id)) return null;
      const parsed = newStepSchema.safeParse({ item_id: p.payload.item_id, text: p.payload.text });
      return parsed.success ? { kind: p.kind, quote: p.quote, payload: { ...parsed.data } } : null;
    }
    case "complete_step": {
      if (!known.steps.has(p.payload.step_id)) return null;
      return stepIdSchema.safeParse({ id: p.payload.step_id }).success ? { kind: p.kind, quote: p.quote, payload: { step_id: p.payload.step_id } } : null;
    }
    case "create_plan": {
      const item = blank(p.payload.item_id);
      const step = blank(p.payload.step_id);
      if (item && !known.items.has(item)) return null;
      if (step && !known.steps.has(step)) return null;
      const at = localToUtc(p.payload.trigger_at_local, tz);
      if (!at || at.getTime() < now.getTime() - PAST_GRACE_MS) return null;
      const [date, time] = p.payload.trigger_at_local.trim().split(/[T ]/) as [string, string];
      const parsed = planSchema.safeParse({
        date,
        time: time.slice(0, 5),
        trigger_place: blank(p.payload.trigger_place),
        action: p.payload.action,
        item_id: item,
        step_id: step,
      });
      if (!parsed.success) return null;
      return { kind: p.kind, quote: p.quote, payload: { ...parsed.data, trigger_at: at.toISOString() } };
    }
    case "complete_plan": {
      if (!known.plans.has(p.payload.plan_id)) return null;
      return planIdSchema.safeParse({ id: p.payload.plan_id }).success ? { kind: p.kind, quote: p.quote, payload: { plan_id: p.payload.plan_id } } : null;
    }
    case "park_item": {
      if (!known.items.has(p.payload.item_id)) return null;
      const parsed = parkSchema.safeParse({ id: p.payload.item_id, park_reason: p.payload.reason, review_on: p.payload.review_on });
      return parsed.success
        ? { kind: p.kind, quote: p.quote, payload: { item_id: parsed.data.id, reason: parsed.data.park_reason, review_on: parsed.data.review_on } }
        : null;
    }
    case "suggest_track": {
      const parsed = newTrackSchema.pick({ name: true, description: true }).safeParse({ name: p.payload.name, description: blank(p.payload.description) });
      return parsed.success ? { kind: p.kind, quote: p.quote, payload: { ...parsed.data } } : null;
    }
  }
}

export function checkProposals(
  raw: RawProposal[],
  input: { transcript: string; known: KnownIds; now: Date; tz: string },
): { kept: CheckedProposal[]; dropped: number } {
  const kept: CheckedProposal[] = [];
  let dropped = 0;
  for (const p of raw) {
    const ok = quoteIsInTranscript(p.quote, input.transcript) ? checkOne(p, input.known, input.now, input.tz) : null;
    if (ok) kept.push(ok);
    else dropped++;
  }
  const capped = kept.slice(0, MAX_PROPOSALS);
  return { kept: capped, dropped: dropped + (kept.length - capped.length) };
}
