"use client";
/**
 * The frame of every review step: the fields (passed in as children, rendered
 * on the server), the week and step as hidden fields, Back and Next.
 * Saving a step redirects to the next one (lib/actions/review.ts).
 *
 * Unsaved typing survives "Back" (or a tab switch): while you type, the step's
 * text is kept as a draft in this browser tab (sessionStorage), and put back
 * when you return to the step. The draft is dropped when the step is saved.
 * Storage can be unavailable (private mode, blocked), so every access is
 * wrapped: the page must work the same without it.
 */
import Link from "next/link";
import { useEffect, useRef, type ReactNode } from "react";
import { saveReviewStep } from "@/lib/actions/review";
import { ActionForm } from "@/components/ActionForm";
import { SubmitButton } from "@/components/SubmitButton";
import { buttonStyles } from "@/components/ui";

type Draftable = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

function draftFields(root: HTMLElement): Draftable[] {
  return [...root.querySelectorAll<Draftable>("textarea, input, select")].filter(
    (el) => el.name && !(el instanceof HTMLInputElement && (el.type === "hidden" || el.type === "radio")),
  );
}

export function ReviewStepForm({
  week,
  step,
  backHref,
  nextLabel = "Next",
  children,
}: {
  week: string;
  step: number;
  backHref: string | null;
  nextLabel?: string;
  children: ReactNode;
}) {
  const wrapper = useRef<HTMLDivElement>(null);
  const key = `review-draft:${week}:${step}`;

  // Put a draft back, if there is one.
  useEffect(() => {
    const root = wrapper.current;
    if (!root) return;
    try {
      const saved = sessionStorage.getItem(key);
      if (!saved) return;
      const values = JSON.parse(saved) as Record<string, string>;
      for (const el of draftFields(root)) if (el.name in values) el.value = values[el.name]!;
    } catch {
      // No storage, or a damaged draft: start from the saved answers.
    }
  }, [key]);

  const saveDraft = () => {
    const root = wrapper.current;
    if (!root) return;
    try {
      const values = Object.fromEntries(draftFields(root).map((el) => [el.name, el.value]));
      sessionStorage.setItem(key, JSON.stringify(values));
    } catch {
      // Storage unavailable: nothing to do.
    }
  };

  const dropDraft = () => {
    try {
      sessionStorage.removeItem(key);
    } catch {
      // Storage unavailable: nothing to do.
    }
  };

  return (
    <div ref={wrapper} onInput={saveDraft} onChange={saveDraft} onSubmitCapture={dropDraft}>
      <ActionForm
        action={saveReviewStep}
        className="flex flex-col gap-5"
        actions={
          <div className="grid grid-cols-[auto_1fr] gap-2 pt-2">
            {backHref ? (
              <Link href={backHref} className={buttonStyles.secondary}>
                Back
              </Link>
            ) : (
              <span />
            )}
            <SubmitButton pendingLabel="Saving…">{nextLabel}</SubmitButton>
          </div>
        }
      >
        <input type="hidden" name="week_start" value={week} />
        <input type="hidden" name="step" value={step} />
        {children}
      </ActionForm>
    </div>
  );
}
