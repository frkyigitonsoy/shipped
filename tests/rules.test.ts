// Spec §11.1, §11.2 and §11.6: the business rules in lib/rules.ts.
//
// These test the *friendly* layer (server actions call these functions before
// touching the database). The database has its own guard for the same rule:
//
//   create unique index one_live_item_per_track on items (user_id, track) where status = 'live';
//
// That index lives in supabase/migrations/0001_init.sql. It is a "partial"
// unique index: uniqueness of (user_id, track) is only checked among rows whose
// status is 'live', so you can have many parked/retired/done items per track but
// never two live ones. Postgres rejects a second live row with error 23505
// (unique_violation), which lib/actions/items.ts turns into a readable message.
// It is verified against the real database in docs/RUNBOOK.md ("Check the rules
// in SQL"), because unit tests here deliberately do not need a database (ADR 0012).
import { describe, expect, it } from "vitest";
import {
  checkBuildGates,
  checkCanGoLive,
  checkPark,
  checkPlanAction,
  checkRetire,
  checkStatusChange,
  countWords,
  cycleEndsOn,
  defaultReviewOn,
  isPastGate,
  type ItemFacts,
} from "../lib/rules";

const TODAY = "2026-09-26";

const live = (id: string, track: ItemFacts["track"], extra: Partial<ItemFacts> = {}): ItemFacts => ({
  id,
  track,
  status: "live",
  title: `Item ${id}`,
  ...extra,
});

describe("rule 1: one live item per track", () => {
  const threeLive = [live("a", "cash"), live("b", "build"), live("c", "signal")];

  it("a fourth live item is rejected in every track", () => {
    for (const track of ["cash", "build", "signal"] as const) {
      const result = checkCanGoLive(threeLive, track, "new");
      expect(result.ok).toBe(false);
    }
  });

  it("the refusal names the item in the way", () => {
    const result = checkCanGoLive(threeLive, "cash", "new");
    expect(result).toEqual({
      ok: false,
      message: 'Cash already has a live item: "Item a". Park it, retire it or mark it done first.',
    });
  });

  it("an empty track accepts a live item", () => {
    expect(checkCanGoLive([live("b", "build")], "cash", "new")).toEqual({ ok: true });
  });

  it("parked, retired and done items don't occupy the slot", () => {
    const items: ItemFacts[] = [
      { id: "p", track: "cash", status: "parked" },
      { id: "r", track: "cash", status: "retired" },
      { id: "d", track: "cash", status: "done" },
    ];
    expect(checkCanGoLive(items, "cash", "new").ok).toBe(true);
  });

  it("an item doesn't block itself (re-saving the live item is fine)", () => {
    expect(checkCanGoLive([live("a", "cash")], "cash", "a").ok).toBe(true);
  });
});

describe("rule 2: parking needs a reason and a date; retiring needs a lesson", () => {
  it("parking without a reason is rejected", () => {
    expect(checkPark({ reason: "", reviewOn: "2026-10-26" }, TODAY).ok).toBe(false);
    expect(checkPark({ reason: "   ", reviewOn: "2026-10-26" }, TODAY).ok).toBe(false);
    expect(checkPark({ reason: null, reviewOn: "2026-10-26" }, TODAY).ok).toBe(false);
  });

  it("parking without a review date is rejected", () => {
    expect(checkPark({ reason: "Client work first", reviewOn: "" }, TODAY).ok).toBe(false);
    expect(checkPark({ reason: "Client work first", reviewOn: undefined }, TODAY).ok).toBe(false);
    expect(checkPark({ reason: "Client work first", reviewOn: "someday" }, TODAY).ok).toBe(false);
  });

  it("a review date must be in the future", () => {
    expect(checkPark({ reason: "Later", reviewOn: TODAY }, TODAY).ok).toBe(false);
    expect(checkPark({ reason: "Later", reviewOn: "2026-09-27" }, TODAY).ok).toBe(true);
  });

  it("the default review date is 30 days out", () => {
    expect(defaultReviewOn(TODAY)).toBe("2026-10-26");
    expect(checkPark({ reason: "Later", reviewOn: defaultReviewOn(TODAY) }, TODAY).ok).toBe(true);
  });

  it("retiring without a lesson is rejected", () => {
    expect(checkRetire({ lesson: "" }).ok).toBe(false);
    expect(checkRetire({ lesson: " \n " }).ok).toBe(false);
    expect(checkRetire({ lesson: null }).ok).toBe(false);
    expect(checkRetire({ lesson: "Nobody pays for a nicer to-do list." }).ok).toBe(true);
  });
});

describe("rule 3: plan validation rejects vague actions", () => {
  it("fewer than 4 words is rejected, with the hint", () => {
    for (const action of ["", "work", "write the thing", "  do   it   now  "]) {
      const result = checkPlanAction(action);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.message).toContain("Name the exact first action");
    }
  });

  it("4 or more words is accepted", () => {
    expect(checkPlanAction("open the draft file").ok).toBe(true);
    expect(checkPlanAction("open the draft and write the intro").ok).toBe(true);
  });

  it("counts words across any whitespace", () => {
    expect(countWords("open\tthe\ndraft  now")).toBe(4);
  });
});

describe("6-week bets", () => {
  it("a new bet's gate is 42 days out", () => {
    expect(cycleEndsOn(TODAY)).toBe("2026-11-07");
  });

  it("a build item needs gates written on day one", () => {
    expect(checkBuildGates("").ok).toBe(false);
    expect(checkBuildGates("Continue if 3 people pay. Kill if nobody replies.").ok).toBe(true);
  });

  const bet = live("bet", "build", { cycle_ends_on: TODAY });

  it("a live bet is past its gate on and after the gate date", () => {
    expect(isPastGate(bet, "2026-09-25")).toBe(false);
    expect(isPastGate(bet, TODAY)).toBe(true);
    expect(isPastGate(bet, "2026-10-01")).toBe(true);
  });

  it("only live build items have gates", () => {
    expect(isPastGate({ ...bet, track: "cash" }, TODAY)).toBe(false);
    expect(isPastGate({ ...bet, status: "parked" }, TODAY)).toBe(false);
  });

  it("a bet at its gate can't be parked, finished or retired around the gate review", () => {
    for (const next of ["parked", "done", "retired"] as const) {
      expect(checkStatusChange(bet, next, TODAY).ok).toBe(false);
    }
  });

  it("before the gate, a bet can be parked like anything else", () => {
    expect(checkStatusChange(bet, "parked", "2026-09-20").ok).toBe(true);
  });
});
