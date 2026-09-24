"use client";
/**
 * The frame of every review step: the fields (passed in as children, rendered
 * on the server), the week and step as hidden fields, Back and Next.
 * Saving a step redirects to the next one (lib/actions/review.ts).
 */
import Link from "next/link";
import type { ReactNode } from "react";
import { saveReviewStep } from "@/lib/actions/review";
import { ActionForm } from "@/components/ActionForm";
import { SubmitButton } from "@/components/SubmitButton";
import { buttonStyles } from "@/components/ui";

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
  return (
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
  );
}
