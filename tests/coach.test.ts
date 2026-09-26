// v2 §7.5: coaching. The model is mocked; these are the code paths around it.
import { describe, expect, it } from "vitest";
import { adviceFrom, checkBreakdown, checkPlanCheck, checkProceed, checkStuck, splitOutcome, stuckRoute } from "../lib/coach/checks";
import { soundsLikeDistress } from "../lib/coach/distress";

const off = { ok: false as const, reason: "off" as const, message: "AI is off (no key)." };
const budget = { ok: false as const, reason: "budget" as const, message: "Today's AI budget is used up; back to the manual way until tomorrow." };
const broken = { ok: false as const, reason: "error" as const, message: "timeout" };

describe("the distress guard", () => {
  it("the keyword pre-check catches Turkish and English", () => {
    expect(soundsLikeDistress("I don't want to live like this")).toBe(true);
    expect(soundsLikeDistress("Artık yaşamak istemiyorum")).toBe(true);
    expect(soundsLikeDistress("bazen intiharı düşünüyorum")).toBe(true);
    expect(soundsLikeDistress("I feel hopeless about everything")).toBe(true);
  });

  it("ordinary work friction doesn't trigger it", () => {
    expect(soundsLikeDistress("The offer draft feels pointless and boring")).toBe(false);
    expect(soundsLikeDistress("Teklif çok zor geliyor, nereden başlayacağımı bilmiyorum")).toBe(false);
    expect(soundsLikeDistress(null, "", undefined)).toBe(false);
  });

  it("routes to the distress screen even when the model says all is well", () => {
    const calm = { ok: true as const, data: { message: "Start small.", options: ["Open the doc", "Write one line", "Send one message"], distress: false } };
    expect(stuckRoute(true, calm)).toEqual({ kind: "distress" });
  });

  it("the model's own distress flag also routes there, with no options", () => {
    const flagged = { ok: true as const, data: { message: "", options: [], distress: true } };
    expect(stuckRoute(false, flagged)).toEqual({ kind: "distress" });
  });
});

describe("the stuck coach's output", () => {
  it("needs exactly 3 short options and a message of at most 60 words, no exclamation marks", () => {
    const good = { message: "Pick the smallest version.", options: ["Open the draft file", "Write the first sentence", "List three client names"], distress: false };
    expect(checkStuck(good)).toBeNull();
    expect(checkStuck({ ...good, options: good.options.slice(0, 2) })).toMatch(/exactly 3/);
    expect(checkStuck({ ...good, options: [...good.options.slice(0, 2), "word ".repeat(16)] })).toMatch(/15 words/);
    expect(checkStuck({ ...good, message: "word ".repeat(61) })).toMatch(/60 words/);
    expect(checkStuck({ ...good, message: "You can do it!" })).toMatch(/exclamation/);
  });
});

describe("break it down", () => {
  const ok = { steps: ["Open last week's notes", "Write the offer's first paragraph", "List the three prices", "Send the draft to Deniz"] };
  it("accepts 3–7 verb-first steps of at most 12 words", () => {
    expect(checkBreakdown(ok, [])).toBeNull();
  });
  it("rejects too few, too many, too long, or duplicates of existing steps", () => {
    expect(checkBreakdown({ steps: ok.steps.slice(0, 2) }, [])).toMatch(/3 to 7/);
    expect(checkBreakdown({ steps: [...ok.steps, ...ok.steps] }, [])).toMatch(/3 to 7/);
    expect(checkBreakdown({ steps: [...ok.steps.slice(0, 3), "word ".repeat(13).trim()] }, [])).toMatch(/12 words/);
    expect(checkBreakdown(ok, ["Open last week's notes."])).toMatch(/repeats/);
  });
});

describe("how should I proceed", () => {
  it("enforces the word limits", () => {
    const good = { next_move: "Send the draft to Deniz", cheapest_test: "Ask two clients if they'd pay 20k", question: "Who would pay first?", why: "Your log shows the draft is ready." };
    expect(checkProceed(good)).toBeNull();
    expect(checkProceed({ ...good, next_move: "word ".repeat(31) })).toMatch(/next_move/);
    expect(checkProceed({ ...good, question: "" })).toMatch(/empty/);
  });
});

describe("the plan check never blocks saving", () => {
  it("no answer, AI off, or an incomplete 'not ok' all mean: save as written", () => {
    expect(adviceFrom(null)).toEqual({ ok: true });
    expect(adviceFrom({ ok: true, issue: null, suggestion: null })).toEqual({ ok: true });
    expect(adviceFrom({ ok: false, issue: null, suggestion: "open the doc" })).toEqual({ ok: true });
  });
  it("a clean 'not ok' becomes advice with a suggestion", () => {
    expect(adviceFrom({ ok: false, issue: "Too vague to start", suggestion: "open the offer doc and write the intro" })).toEqual({
      ok: false,
      issue: "Too vague to start",
      suggestion: "open the offer doc and write the intro",
    });
    expect(checkPlanCheck({ ok: false, issue: "word ".repeat(16), suggestion: "x" })).toMatch(/15 words/);
  });
});

describe("every coaching feature falls back when AI is off, over budget or failing", () => {
  it("stuck coach -> the v1 flow", () => {
    for (const r of [off, budget, broken]) expect(stuckRoute(false, r)).toEqual({ kind: "fallback" });
  });
  it("break it down -> a one-line notice, steps by hand", () => {
    expect(splitOutcome(off)).toEqual({ fallback: "AI is off (no key)." });
    expect(splitOutcome(budget)).toEqual({ fallback: budget.message });
    expect(splitOutcome(broken)).toEqual({ fallback: "Couldn't split it this time. Add the steps by hand." });
  });
  it("plan check -> saves", () => {
    expect(adviceFrom(null)).toEqual({ ok: true });
  });
});
