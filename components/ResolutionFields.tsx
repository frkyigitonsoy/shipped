"use client";
/**
 * The forced choice (spec §9.2, ADR 0006): a track already has a live item, so
 * before another can go live, you decide what happens to the current one:
 * park it (with a reason and a review date), retire it (with a lesson), or
 * mark it done. Cancel is always available (it's the sheet's close button).
 *
 * These fields are rendered *inside* another form (add item / make live); their
 * names start with "resolution_" and the server action reads them back.
 */
import { useState } from "react";
import { DEFAULT_PARK_DAYS } from "@/lib/rules";
import { addDays, type LocalDate } from "@/lib/time";
import { Field, Input, Textarea, cx } from "./ui";

type Kind = "park" | "retire" | "done";

const OPTIONS: { kind: Kind; label: string; hint: string }[] = [
  { kind: "park", label: "Park it", hint: "Keep it for later, with a reason and a date to look again." },
  { kind: "retire", label: "Retire it", hint: "Let it go, and keep the lesson." },
  { kind: "done", label: "Mark it done", hint: "It's finished. That counts." },
];

export function ResolutionFields({ currentId, currentTitle, today }: { currentId: string; currentTitle: string; today: LocalDate }) {
  const [kind, setKind] = useState<Kind | null>(null);

  return (
    <fieldset className="flex flex-col gap-3">
      {/* Which item this choice is about. If another item became live in the
          meantime (another tab, another device), the server refuses rather than
          parking or retiring something you didn't see. */}
      <input type="hidden" name="resolution_current_id" value={currentId} />
      <legend className="mb-3 text-[15px] leading-relaxed text-ink-2">
        <span className="font-medium text-ink">&ldquo;{currentTitle}&rdquo;</span> is live in this track. One live item
        per track, so first decide what happens to it.
      </legend>

      {OPTIONS.map((o) => (
        <label
          key={o.kind}
          className={cx(
            "flex cursor-pointer gap-3 rounded-lg border px-4 py-3",
            kind === o.kind ? "border-ink-2 bg-paper-2" : "border-rule",
          )}
        >
          <input
            type="radio"
            name="resolution_kind"
            value={o.kind}
            required
            checked={kind === o.kind}
            onChange={() => setKind(o.kind)}
            className="mt-1 accent-[var(--accent)]"
          />
          <span>
            <span className="block font-medium">{o.label}</span>
            <span className="block text-sm text-ink-2">{o.hint}</span>
          </span>
        </label>
      ))}

      {kind === "park" ? (
        <div className="flex flex-col gap-3 pt-1">
          <Field label="Why park it?" htmlFor="resolution_park_reason">
            <Textarea id="resolution_park_reason" name="resolution_park_reason" required rows={2} placeholder="Client work comes first this month." />
          </Field>
          <Field label="Look at it again on" htmlFor="resolution_review_on">
            <Input
              id="resolution_review_on"
              name="resolution_review_on"
              type="date"
              required
              min={addDays(today, 1)}
              defaultValue={addDays(today, DEFAULT_PARK_DAYS)}
            />
          </Field>
        </div>
      ) : null}

      {kind === "retire" ? (
        <Field label="The lesson, in one sentence" htmlFor="resolution_lesson">
          <Textarea id="resolution_lesson" name="resolution_lesson" required rows={2} placeholder="Nobody pays for a nicer to-do list." />
        </Field>
      ) : null}
    </fieldset>
  );
}
