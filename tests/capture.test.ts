// v2 §6.5: capture parsing. The model is mocked; everything after it is plain
// code that must never trust the model (principle 3).
import { describe, expect, it, vi } from "vitest";
import { AI_BUDGET, callClaude, type AiContext } from "../lib/ai/client";
import { knownIds, type ContextPack } from "../lib/ai/context";
import { FAST } from "../lib/ai/models";
import { captureOutputSchema, type RawProposal } from "../lib/ai/prompts/capture";
import { parseTranscript } from "../lib/capture/parse";
import { MAX_PROPOSALS, checkProposals, localToUtc, normaliseForQuote, quoteIsInTranscript } from "../lib/capture/validate";

const TZ = "Europe/Istanbul";
const ITEM = "11111111-1111-4111-8111-111111111111";
const STEP = "22222222-2222-4222-8222-222222222222";
const TRACK = "33333333-3333-4333-8333-333333333333";
const PLAN = "44444444-4444-4444-8444-444444444444";
// Saturday 26 Sep 2026, 22:30 in Istanbul (19:30 UTC).
const NOW = new Date("2026-09-26T19:30:00Z");

const pack: ContextPack = {
  now: { date: "2026-09-26", time: "22:30", weekday: "Saturday", timezone: TZ },
  morning_time: "09:00",
  evening_time: "21:00",
  tracks: [{ id: TRACK, name: "Cash", runs_bets: false }],
  live_items: [{ id: ITEM, title: "Consulting offer", track: "Cash", track_id: TRACK, why: null, next_steps: [{ id: STEP, text: "Draft the offer" }] }],
  open_plans: [{ id: PLAN, when_local: "2026-09-27T10:00", place: null, action: "call the accountant about fees", item_id: null, step_id: null }],
  recent_log: [],
  parked_titles: [],
};
const known = knownIds(pack);
const TRANSCRIPT = "Bugün muhasebeciyle konuştum, yarın sabah 9'da teklifi hazırlayacağım";
const check = (raw: RawProposal[], transcript = TRANSCRIPT) => checkProposals(raw, { transcript, known, now: NOW, tz: TZ });

describe("the quote must be in the transcript", () => {
  it("matches ignoring case, whitespace and punctuation (Turkish too)", () => {
    expect(quoteIsInTranscript("muhasebeciyle konuştum", TRANSCRIPT)).toBe(true);
    expect(quoteIsInTranscript("BUGÜN   muhasebeciyle, konuştum!", TRANSCRIPT)).toBe(true);
    expect(quoteIsInTranscript("yarın sabah 9da", TRANSCRIPT)).toBe(false); // the apostrophe becomes a space, so "9'da" ≠ "9da"
    expect(normaliseForQuote("İstanbul, 9'da!")).toBe("istanbul 9 da");
  });

  it("a proposal whose quote isn't there is dropped", () => {
    const r = check([{ kind: "log_entry", quote: "I sent the invoice", payload: { moved_forward: "Sent the invoice", learned: null, first_step: null, item_id: null } }]);
    expect(r.kept).toHaveLength(0);
    expect(r.dropped).toBe(1);
  });
});

describe("ids must come from the context pack", () => {
  it("an unknown item, step, plan or track id drops the proposal", () => {
    const other = "99999999-9999-4999-8999-999999999999";
    const q = "teklifi hazırlayacağım";
    const r = check([
      { kind: "add_step", quote: q, payload: { item_id: other, text: "Prepare the offer" } },
      { kind: "complete_step", quote: q, payload: { step_id: other } },
      { kind: "complete_plan", quote: q, payload: { plan_id: other } },
      { kind: "create_item", quote: q, payload: { track_id: other, title: "Offer", why: null } },
      { kind: "log_entry", quote: q, payload: { moved_forward: "x moved", learned: null, first_step: null, item_id: other } },
    ]);
    expect(r.kept).toHaveLength(0);
    expect(r.dropped).toBe(5);
  });

  it("known ids pass", () => {
    const r = check([{ kind: "add_step", quote: "teklifi hazırlayacağım", payload: { item_id: ITEM, text: "Teklifi hazırla" } }]);
    expect(r.kept).toHaveLength(1);
  });
});

describe("plan times: local to UTC, and never in the past", () => {
  it("converts in the owner's zone, including across midnight", () => {
    expect(localToUtc("2026-09-27T09:00", TZ)?.toISOString()).toBe("2026-09-27T06:00:00.000Z");
    // 01:30 on the 27th in Istanbul is still the 26th in UTC.
    expect(localToUtc("2026-09-27T01:30", TZ)?.toISOString()).toBe("2026-09-26T22:30:00.000Z");
    expect(localToUtc("tomorrow 9", TZ)).toBeNull();
  });

  it("the spec's example becomes a plan for tomorrow at 09:00 with its quote", () => {
    const r = check([
      {
        kind: "log_entry",
        quote: "Bugün muhasebeciyle konuştum",
        payload: { moved_forward: "Muhasebeciyle konuştum", learned: null, first_step: null, item_id: null },
      },
      {
        kind: "create_plan",
        quote: "yarın sabah 9'da teklifi hazırlayacağım",
        payload: { trigger_at_local: "2026-09-27T09:00", trigger_place: null, action: "teklifi hazırlamaya başla, ilk paragrafı yaz", item_id: ITEM, step_id: null },
      },
    ]);
    expect(r.dropped).toBe(0);
    expect(r.kept.map((p) => p.kind)).toEqual(["log_entry", "create_plan"]);
    expect(r.kept[1]!.payload).toMatchObject({ date: "2026-09-27", time: "09:00", trigger_at: "2026-09-27T06:00:00.000Z" });
  });

  it("a plan in the past is dropped", () => {
    const r = check([
      { kind: "create_plan", quote: "teklifi hazırlayacağım", payload: { trigger_at_local: "2026-09-26T09:00", trigger_place: null, action: "prepare the offer draft now", item_id: null, step_id: null } },
    ]);
    expect(r.kept).toHaveLength(0);
  });
});

describe("limits and schemas", () => {
  it("keeps at most 12 proposals", () => {
    const many: RawProposal[] = Array.from({ length: 15 }, () => ({
      kind: "log_entry" as const,
      quote: "muhasebeciyle konuştum",
      payload: { moved_forward: "Talked to the accountant", learned: null, first_step: null, item_id: null },
    }));
    const r = check(many);
    expect(r.kept).toHaveLength(MAX_PROPOSALS);
    expect(r.dropped).toBe(3);
  });

  it("payloads go through the manual forms' schemas (a 2-character step is refused)", () => {
    const r = check([{ kind: "add_step", quote: "teklifi hazırlayacağım", payload: { item_id: ITEM, text: "ok" } }]);
    expect(r.kept).toHaveLength(0);
  });

  it("evening mode: tomorrow's first step rides on the log entry", () => {
    const r = check(
      [
        {
          kind: "log_entry",
          quote: "muhasebeciyle konuştum",
          payload: { moved_forward: "Muhasebeciyle konuştum", learned: null, first_step: "Teklifin ilk paragrafını yaz", item_id: ITEM },
        },
      ],
      TRANSCRIPT,
    );
    expect(r.kept[0]!.payload).toMatchObject({ first_step: "Teklifin ilk paragrafını yaz", item_id: ITEM });
  });
});

describe("AI failure degrades to v1", () => {
  it("parseTranscript: budget reached -> no proposals, a one-line notice, transcript kept by the caller", async () => {
    const call = vi.fn().mockResolvedValue({ ok: false, reason: "budget", message: AI_BUDGET });
    const r = await parseTranscript({ transcript: TRANSCRIPT, mode: "evening", pack, now: NOW, tz: TZ }, call);
    expect(r).toEqual({ kept: [], dropped: 0, notice: AI_BUDGET });
    expect(call.mock.calls[0]![0]).toContain("Mode: evening");
  });

  it("callClaude: over the daily budget -> skipped (no model call), logged as not ok", async () => {
    const inserted: unknown[] = [];
    const db = fakeDb({ ai_calls: [{ usd: 0.6 }, { usd: 0.45 }] }, inserted);
    process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-that-is-long-enough";
    process.env.MAX_AI_USD_PER_DAY = "1.00";
    const ctx: AiContext = { db, userId: "u", tz: TZ, now: NOW };
    const result = await callClaude(ctx, { feature: "capture_parse", model: FAST, system: "s", prompt: "p", schema: captureOutputSchema, timeoutMs: 1000 });
    expect(result).toMatchObject({ ok: false, reason: "budget" });
    expect(inserted).toEqual([expect.objectContaining({ feature: "capture_parse", ok: false, error: "budget reached" })]);
  });

  it("callClaude: no key -> 'AI is off (no key)', nothing logged", async () => {
    delete process.env.ANTHROPIC_API_KEY;
    const inserted: unknown[] = [];
    const result = await callClaude({ db: fakeDb({}, inserted), userId: "u", tz: TZ }, { feature: "stuck", model: FAST, system: "s", prompt: "p", schema: captureOutputSchema, timeoutMs: 1000 });
    expect(result).toEqual({ ok: false, reason: "off", message: "AI is off (no key)." });
    expect(inserted).toEqual([]);
  });
});

/** A stand-in for the Supabase client: enough for the budget sum and the ai_calls insert. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fakeDb(tables: Record<string, unknown[]>, inserted: unknown[]): any {
  const query = (rows: unknown[]) => {
    const q = {
      select: () => q,
      eq: () => q,
      gte: () => q,
      lt: () => q,
      then: (resolve: (v: { data: unknown[]; error: null }) => void) => resolve({ data: rows, error: null }),
    };
    return q;
  };
  return {
    from: (table: string) => ({
      ...query(tables[table] ?? []),
      insert: async (row: unknown) => {
        inserted.push(row);
        return { error: null };
      },
    }),
  };
}
