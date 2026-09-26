// Spec §11.1, §11.2 and §11.6: the business rules in lib/rules.ts.
//
// These test the *friendly* layer (server actions call these functions before
// touching the database). The database has its own guard for the same rule:
//
//   create unique index one_live_item_per_track on items (user_id, track_id) where status = 'live';
//
// That index lives in supabase/migrations/0003_v2.sql (v1 keyed it on the old
// track enum). It is a "partial" unique index: uniqueness of (user_id, track_id)
// is only checked among rows whose
// status is 'live', so you can have many parked/retired/done items per track but
// never two live ones. Postgres rejects a second live row with error 23505
// (unique_violation), which lib/actions/items.ts turns into a readable message.
// It is verified against the real database in docs/RUNBOOK.md ("Check the rules
// in SQL"), because unit tests here deliberately do not need a database (ADR 0012).
import { describe, expect, it } from "vitest";
import {
  checkArchive,
  checkBetGates,
  checkCanGoLive,
  checkCapChange,
  checkPark,
  checkPlanAction,
  checkRetire,
  checkStatusChange,
  checkTrackCap,
  checkTrackName,
  countWords,
  cycleEndsOn,
  defaultReviewOn,
  isPastGate,
  type ItemFacts,
} from "../lib/rules";

const TODAY = "2026-09-26";

// Tracks are rows now (v2 §3.1); these ids stand in for their uuids.
const CASH = "track-cash";
const BUILD = "track-build";
const SIGNAL = "track-signal";
const FAMILY = "track-family";

const live = (id: string, track_id: string, extra: Partial<ItemFacts> = {}): ItemFacts => ({
  id,
  track_id,
  status: "live",
  title: `Item ${id}`,
  ...extra,
});

describe("rule 1: one live item per track (by track_id)", () => {
  const fourLive = [live("a", CASH), live("b", BUILD), live("c", SIGNAL), live("d", FAMILY)];

  it("another live item is rejected in every track", () => {
    for (const track of [CASH, BUILD, SIGNAL, FAMILY]) {
      const result = checkCanGoLive(fourLive, track, "Any", "new");
      expect(result.ok).toBe(false);
    }
  });

  it("the refusal names the track and the item in the way", () => {
    const result = checkCanGoLive(fourLive, CASH, "Cash", "new");
    expect(result).toEqual({
      ok: false,
      message: 'Cash already has a live item: "Item a". Park it, retire it or mark it done first.',
    });
  });

  it("an empty track accepts a live item", () => {
    expect(checkCanGoLive([live("b", BUILD)], CASH, "Cash", "new")).toEqual({ ok: true });
  });

  it("parked, retired and done items don't occupy the slot", () => {
    const items: ItemFacts[] = [
      { id: "p", track_id: CASH, status: "parked" },
      { id: "r", track_id: CASH, status: "retired" },
      { id: "d", track_id: CASH, status: "done" },
    ];
    expect(checkCanGoLive(items, CASH, "Cash", "new").ok).toBe(true);
  });

  it("an item doesn't block itself (re-saving the live item is fine)", () => {
    expect(checkCanGoLive([live("a", CASH)], CASH, "Cash", "a").ok).toBe(true);
  });

  it("two tracks with the same name are still different slots", () => {
    expect(checkCanGoLive([live("a", "old-cash")], "new-cash", "Cash", "new").ok).toBe(true);
  });
});

describe("tracks: the active-track cap, names, archiving (v2 §3.1, §4.5)", () => {
  it("adding a track beyond the cap is refused with a friendly message", () => {
    const result = checkTrackCap(4, 4);
    expect(result).toEqual({
      ok: false,
      message: "You have 4 active tracks, the most your settings allow (4). Archive one first, or raise the limit in Settings.",
    });
    expect(checkTrackCap(3, 4).ok).toBe(true);
    expect(checkTrackCap(1, 1).ok).toBe(false);
  });

  it("the cap can't drop below what's active, and stays within 1–6", () => {
    expect(checkCapChange(3, 4).ok).toBe(false);
    expect(checkCapChange(4, 4).ok).toBe(true);
    expect(checkCapChange(0, 0).ok).toBe(false);
    expect(checkCapChange(7, 2).ok).toBe(false);
  });

  it("two active tracks can't share a name (case-insensitive), except a track with itself", () => {
    const active = [{ id: CASH, name: "Cash" }];
    expect(checkTrackName("cash", active).ok).toBe(false);
    expect(checkTrackName(" CASH ", active).ok).toBe(false);
    expect(checkTrackName("Cash", active, CASH).ok).toBe(true);
    expect(checkTrackName("Family business", active).ok).toBe(true);
  });

  it("a name needs 2 to 40 characters", () => {
    expect(checkTrackName("A", []).ok).toBe(false);
    expect(checkTrackName("  ", []).ok).toBe(false);
    expect(checkTrackName("x".repeat(41), []).ok).toBe(false);
    expect(checkTrackName("Ok", []).ok).toBe(true);
  });

  it("archiving needs a reason", () => {
    expect(checkArchive("").ok).toBe(false);
    expect(checkArchive("  ").ok).toBe(false);
    expect(checkArchive("Paused for the winter").ok).toBe(true);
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

describe("6-week bets (any track with runs_bets on)", () => {
  it("a new bet's gate is 42 days out", () => {
    expect(cycleEndsOn(TODAY)).toBe("2026-11-07");
  });

  it("a live item in a bets track needs gates written on day one", () => {
    expect(checkBetGates("").ok).toBe(false);
    expect(checkBetGates("  \n ").ok).toBe(false);
    expect(checkBetGates("Continue if 3 people pay. Kill if nobody replies.").ok).toBe(true);
  });

  const bet = live("bet", BUILD, { cycle_ends_on: TODAY, runs_bets: true });

  it("a live bet is past its gate on and after the gate date", () => {
    expect(isPastGate(bet, "2026-09-25")).toBe(false);
    expect(isPastGate(bet, TODAY)).toBe(true);
    expect(isPastGate(bet, "2026-10-01")).toBe(true);
  });

  it("only live items in a bets track have gates, whatever the track is called", () => {
    expect(isPastGate({ ...bet, runs_bets: false }, TODAY)).toBe(false);
    expect(isPastGate({ ...bet, status: "parked" }, TODAY)).toBe(false);
    expect(isPastGate(live("fam", FAMILY, { cycle_ends_on: TODAY, runs_bets: true }), TODAY)).toBe(true);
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
