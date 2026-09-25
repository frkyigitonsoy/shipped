// lib/safe-next.ts: after login, only ever redirect to our own pages.
import { describe, expect, it } from "vitest";
import { safeNext } from "../lib/safe-next";

describe("safeNext: no open redirects", () => {
  it("keeps normal paths on this site", () => {
    expect(safeNext("/log")).toBe("/log");
    expect(safeNext("/plans/abc?x=1#top")).toBe("/plans/abc?x=1#top");
    expect(safeNext("/review?week=2026-09-21&step=3")).toBe("/review?week=2026-09-21&step=3");
  });

  it("falls back to Today when there's nothing usable", () => {
    expect(safeNext(null)).toBe("/");
    expect(safeNext(undefined)).toBe("/");
    expect(safeNext("")).toBe("/");
    expect(safeNext("log")).toBe("/");
  });

  it("refuses other sites, however they're disguised", () => {
    for (const evil of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "/\t/evil.example", // browsers drop the tab: "//evil.example"
      "/\n/evil.example",
      "/\r\n/evil.example",
      "javascript:alert(1)",
    ]) {
      expect(safeNext(evil), evil).toBe("/");
    }
  });
});
