"use client";
/**
 * "Draft ready" (v2 §8.3): the copilot's reading of the week on step 1 of the
 * review. Every part can be edited or removed, or the whole draft discarded.
 * With less than about two weeks of data it shows the week's numbers instead
 * of patterns.
 */
import { useState, useTransition } from "react";
import { discardReviewDraft, draftReview, saveReviewDraft, type ReviewDraft } from "@/lib/actions/reviewCopilot";
import { ActionForm } from "@/components/ActionForm";
import { callAction } from "@/components/callAction";
import { SubmitButton } from "@/components/SubmitButton";
import { Button, Textarea } from "@/components/ui";

export type Fact = { key: string; label: string; value: number };

export function DraftPanel({
  week,
  initial,
  facts,
  labels,
  sufficiency,
}: {
  week: string;
  initial: ReviewDraft | null;
  /** The headline numbers, from code (never from the model). */
  facts: Fact[];
  labels: Record<string, string>;
  /** Shown instead of patterns when there's too little data yet. */
  sufficiency: string | null;
}) {
  const [draft, setDraft] = useState<ReviewDraft | null>(initial);
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, startTransition] = useTransition();

  const ask = () =>
    startTransition(async () => {
      setNote(null);
      const r = await callAction(() => draftReview(week));
      if (!r.ok) return setNote(r.message);
      if ("fallback" in r.data) return setNote(r.data.fallback);
      setDraft(r.data.draft);
    });

  const numbers = (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
      {facts.map((f) => (
        <div key={f.key} className="flex items-baseline justify-between gap-2 border-b border-rule py-1">
          <dt className="text-ink-2">{f.label}</dt>
          <dd className="tabular font-medium">{f.value}</dd>
        </div>
      ))}
    </dl>
  );

  if (!draft) {
    return (
      <section className="mb-6 flex flex-col gap-3 rounded-lg border border-rule px-4 py-4">
        <h2 className="text-[15px] font-semibold">This week in numbers</h2>
        {sufficiency ? <p className="text-sm text-ink-2">{sufficiency}</p> : null}
        {numbers}
        <Button variant="secondary" className="min-h-10 px-4 text-sm" onClick={ask} disabled={pending}>
          {pending ? "Drafting the week… (up to a minute)" : "Draft this week for me"}
        </Button>
        {note ? <p className="text-sm text-ink-2">{note}</p> : null}
      </section>
    );
  }

  return (
    <section className="mb-6 flex flex-col gap-3 rounded-lg border border-rule px-4 py-4">
      <h2 className="text-[15px] font-semibold">Draft ready</h2>
      <ActionForm
        action={saveReviewDraft}
        onSuccess={() => setSaved(true)}
        className="flex flex-col gap-3"
        actions={
          <div className="flex items-center gap-2">
            <SubmitButton variant="secondary" className="min-h-10 px-4 text-sm">
              Save edits
            </SubmitButton>
            {saved ? <span className="text-sm text-calm">Saved.</span> : null}
          </div>
        }
      >
        <input type="hidden" name="id" value={draft.id} />
        <label htmlFor="draft-summary" className="text-sm font-medium text-ink-2">
          Summary
        </label>
        <Textarea id="draft-summary" name="summary" rows={4} defaultValue={draft.summary} onInput={() => setSaved(false)} />

        {sufficiency ? (
          <>
            <p className="text-sm text-ink-2">{sufficiency}</p>
            {numbers}
          </>
        ) : draft.patterns.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-ink-2">Patterns (untick to remove)</legend>
            {draft.patterns.map((p, i) => (
              <label key={i} className="flex items-start gap-3 rounded-lg border border-rule px-3 py-2">
                <input type="checkbox" name="keep_pattern" value={i} defaultChecked className="mt-1 accent-[var(--accent)]" onChange={() => setSaved(false)} />
                <span className="flex flex-col">
                  <span className="text-[15px]">{p.text}</span>
                  <span className="text-xs text-ink-3">From: {p.stat_keys.map((k) => labels[k] ?? k).join(", ")}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}

        {draft.plan_challenges.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-medium text-ink-2">About next week&apos;s plans (untick to remove)</legend>
            {draft.plan_challenges.map((c, i) => (
              <label key={i} className="flex items-start gap-3 rounded-lg border border-rule px-3 py-2">
                <input type="checkbox" name="keep_challenge" value={i} defaultChecked className="mt-1 accent-[var(--accent)]" onChange={() => setSaved(false)} />
                <span className="flex flex-col text-[15px]">
                  <span>{c.issue}</span>
                  <span className="text-ink-2">Try: {c.suggestion}</span>
                </span>
              </label>
            ))}
          </fieldset>
        ) : null}

        <label htmlFor="draft-ramp" className="text-sm font-medium text-ink-2">
          The ramp
        </label>
        <Textarea id="draft-ramp" name="ramp_note" rows={2} defaultValue={draft.ramp_note} onInput={() => setSaved(false)} />
        <p className="text-sm text-ink-3">The partner email draft is on the last step.</p>
      </ActionForm>
      <ActionForm
        action={discardReviewDraft}
        onSuccess={() => setDraft(null)}
        className="contents"
        actions={
          <SubmitButton variant="quiet" className="self-start px-0 text-sm" pendingLabel="…">
            Discard the draft
          </SubmitButton>
        }
      >
        <input type="hidden" name="id" value={draft.id} />
      </ActionForm>
    </section>
  );
}
