"use client";
/**
 * Focused blocks (v2 §4.4): "Start block" opens a sheet with 25 / 50 / 90
 * minutes (default 50), linked to the track and its live item; the block page
 * counts down and offers Finish or Stop early.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { finishBlock, startBlock } from "@/lib/actions/blocks";
import { BLOCK_LENGTHS, DEFAULT_BLOCK_MINUTES } from "@/lib/ramp";
import { ActionForm } from "./ActionForm";
import { Sheet } from "./Sheet";
import { SubmitButton } from "./SubmitButton";
import { Button, cx } from "./ui";

export function StartBlockButton({
  trackId,
  itemId,
  label,
  className,
}: {
  trackId: string;
  itemId: string | null;
  /** What the block is for, shown in the sheet's title. */
  label: string;
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [minutes, setMinutes] = useState<number>(DEFAULT_BLOCK_MINUTES);
  return (
    <>
      <Button variant="secondary" className={className ?? "min-h-10 px-4 text-sm"} onClick={() => setOpen(true)}>
        Start block
      </Button>
      <Sheet open={open} onClose={() => setOpen(false)} title={`Block: ${label}`}>
        <ActionForm
          action={startBlock}
          onSuccess={({ id }) => {
            setOpen(false);
            router.push(`/blocks/${id}`);
          }}
          actions={<SubmitButton pendingLabel="Starting…" className="w-full">Start {minutes} minutes</SubmitButton>}
        >
          <input type="hidden" name="track_id" value={trackId} />
          {itemId ? <input type="hidden" name="item_id" value={itemId} /> : null}
          <fieldset className="grid grid-cols-3 gap-2">
            <legend className="mb-1.5 text-sm font-medium text-ink-2">How long?</legend>
            {BLOCK_LENGTHS.map((m) => (
              <label
                key={m}
                className={cx(
                  "flex min-h-12 cursor-pointer items-center justify-center rounded-lg border text-[15px]",
                  minutes === m ? "border-ink-2 bg-paper-2 font-medium" : "border-rule text-ink-2",
                )}
              >
                <input type="radio" name="planned_minutes" value={m} checked={minutes === m} onChange={() => setMinutes(m)} className="sr-only" />
                {m} min
              </label>
            ))}
          </fieldset>
          <p className="text-sm text-ink-3">Your phone buzzes when the time is up, even if the app is closed.</p>
        </ActionForm>
      </Sheet>
    </>
  );
}

/** Finish (it counts) or stop early (saved, nothing more). */
export function FinishBlockButtons({ blockId, timeUp, logHref }: { blockId: string; timeUp: boolean; logHref: string }) {
  const router = useRouter();
  const [finished, setFinished] = useState<boolean | null>(null);

  if (finished !== null) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-center text-ink-2">{finished ? "Block done. Log what moved?" : "Saved. Pick it up whenever you're ready."}</p>
        <div className="grid grid-cols-2 gap-2">
          <Button onClick={() => router.push(logHref)}>Log it</Button>
          <Button variant="secondary" onClick={() => router.push("/")}>Back to Today</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <ActionForm
        action={finishBlock}
        onSuccess={({ completed }) => setFinished(completed)}
        actions={<SubmitButton className="w-full" variant={timeUp ? "primary" : "secondary"}>Finish</SubmitButton>}
      >
        <input type="hidden" name="id" value={blockId} />
        <input type="hidden" name="completed" value="true" />
      </ActionForm>
      {timeUp ? null : (
        <ActionForm
          action={finishBlock}
          onSuccess={({ completed }) => setFinished(completed)}
          actions={
            <SubmitButton variant="quiet" className="w-full text-sm" pendingLabel="Saving…">
              Stop early
            </SubmitButton>
          }
        >
          <input type="hidden" name="id" value={blockId} />
          <input type="hidden" name="completed" value="false" />
        </ActionForm>
      )}
    </div>
  );
}
