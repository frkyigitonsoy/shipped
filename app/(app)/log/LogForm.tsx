"use client";
/**
 * The three-line log form. After saving, a brief, quiet confirmation (the one
 * celebration the spec allows: spec §9.8), then the form is ready again.
 */
import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { saveLogEntry } from "@/lib/actions/log";
import { ActionForm } from "@/components/ActionForm";
import { SubmitButton } from "@/components/SubmitButton";
import { Field, Select, Textarea } from "@/components/ui";

export function LogForm({ items, prefill, prefillItem }: { items: { id: string; title: string }[]; prefill?: string; prefillItem?: string }) {
  const router = useRouter();
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const hideTimer = useRef<number | undefined>(undefined);

  return (
    <ActionForm
      action={saveLogEntry}
      resetOnSuccess
      onSuccess={({ count }) => {
        setSavedCount(count);
        window.clearTimeout(hideTimer.current);
        hideTimer.current = window.setTimeout(() => setSavedCount(null), 4000);
        // Came from "Log it" (?moved=…)? Drop the prefill from the address, or the
        // form would offer the same line again and invite a duplicate entry.
        if (prefill) router.replace("/log", { scroll: false });
      }}
      actions={
        <div className="flex items-center gap-4">
          <SubmitButton pendingLabel="Saving…">Log it</SubmitButton>
          {/* Always in the page, so screen readers announce what appears in it. */}
          <p role="status" className="text-[15px] text-calm">
            {savedCount != null ? (
              <span key={savedCount} className="animate-[fade_4s_ease-out_forwards] motion-reduce:animate-none">
                Logged. That&apos;s <span className="tabular font-medium">{savedCount}</span>.
              </span>
            ) : null}
          </p>
        </div>
      }
    >
      <Field label="What moved forward?" htmlFor="moved_forward">
        <Textarea id="moved_forward" name="moved_forward" required rows={2} defaultValue={prefill} placeholder="Sent the proposal to Deniz." />
      </Field>
      <Field label="What did you learn? (optional)" htmlFor="learned">
        <Textarea id="learned" name="learned" rows={2} />
      </Field>
      <Field label="Tomorrow's first step (optional)" htmlFor="first_step">
        <Textarea id="first_step" name="first_step" rows={2} placeholder="Open the draft and write the intro." />
      </Field>
      {items.length > 0 ? (
        <Field label="For which item? (optional)" htmlFor="item_id">
          <Select id="item_id" name="item_id" defaultValue={items.some((i) => i.id === prefillItem) ? prefillItem : ""}>
            <option value="">None</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>
                {i.title}
              </option>
            ))}
          </Select>
        </Field>
      ) : null}
    </ActionForm>
  );
}
