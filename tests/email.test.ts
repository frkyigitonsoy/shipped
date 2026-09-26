// Spec §9.6: the partner email says what happened, plainly. No commentary, no scores.
import { describe, expect, it } from "vitest";
import { buildPartnerEmail, weekRange, type PartnerEmailInput } from "../lib/email";

const base: PartnerEmailInput = {
  ownerName: "Yiğit",
  weekStart: "2026-09-21", // Monday
  timeZone: "Europe/Istanbul",
  reviewCompleted: true,
  entries: [
    { entry_date: "2026-09-23", moved_forward: "Sent the proposal to Deniz." },
    { entry_date: "2026-09-21", moved_forward: "Wrote the first draft." },
  ],
  tracks: [
    { name: "Cash", live: { title: "Client audit", cycle_ends_on: null } },
    { name: "Build", live: { title: "Assay", cycle_ends_on: "2026-11-02" } },
    { name: "Signal", live: null },
    { name: "Family business", live: null },
  ],
  nextWeekPlans: [{ trigger_at: "2026-09-29T04:30:00Z", trigger_place: "at my desk", action: "open the draft and write the intro" }],
  gateDecisions: [],
};

describe("the weekly partner email", () => {
  it("subject names the owner and the week", () => {
    expect(buildPartnerEmail(base).subject).toBe("Yiğit's week — 21–27 Sep 2026");
  });

  it("falls back to a neutral subject without a name", () => {
    expect(buildPartnerEmail({ ...base, ownerName: null }).subject).toBe("Weekly update — 21–27 Sep 2026");
  });

  it("week ranges spanning two months spell both out", () => {
    expect(weekRange("2026-09-28")).toBe("28 Sep – 4 Oct 2026");
  });

  it("says whether the review was done, either way", () => {
    expect(buildPartnerEmail(base).text).toContain("Weekly review: done.");
    expect(buildPartnerEmail({ ...base, reviewCompleted: false }).text).toContain("Weekly review: not done this week.");
  });

  it("lists the count and the moved-forward lines in date order", () => {
    const text = buildPartnerEmail(base).text;
    expect(text).toContain("Shipped this week: 2");
    expect(text.indexOf("Wrote the first draft.")).toBeLessThan(text.indexOf("Sent the proposal"));
    expect(text).toContain("- Mon: Wrote the first draft.");
  });

  it("shows every track, including empty ones, and the bet's gate date", () => {
    const text = buildPartnerEmail(base).text;
    expect(text).toContain("- Cash: Client audit");
    expect(text).toContain("- Build: Assay (gate 2 Nov)");
    expect(text).toContain("- Signal: nothing live");
    expect(text).toContain("- Family business: nothing live");
    // In your track order.
    expect(text.indexOf("- Cash:")).toBeLessThan(text.indexOf("- Build:"));
  });

  it("lists next week's plans as if-then sentences in local time", () => {
    expect(buildPartnerEmail(base).text).toContain("- Tue: If 07:30 at my desk, then I open the draft and write the intro.");
    expect(buildPartnerEmail({ ...base, nextWeekPlans: [] }).text).toContain("Next week's plans:\n- none yet");
  });

  it("mentions gate decisions only when there were some", () => {
    expect(buildPartnerEmail(base).text).not.toContain("Gate decisions");
    const withGate = buildPartnerEmail({ ...base, gateDecisions: [{ title: "Assay", gate_decision: "kill", gate_note: "No one paid." }] });
    expect(withGate.text).toContain("Gate decisions:\n- Assay: kill. No one paid.");
  });

  it("contains no scores, comparisons or streak language", () => {
    const text = buildPartnerEmail(base).text.toLowerCase();
    for (const word of ["%", "streak", "score", "than last week", "missed", "only "]) expect(text).not.toContain(word);
  });
});
