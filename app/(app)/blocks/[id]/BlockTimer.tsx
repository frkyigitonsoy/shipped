"use client";
/** The running block: a countdown, then Finish (or Stop early before the end). */
import { useState } from "react";
import { Countdown } from "@/components/Countdown";
import { FinishBlockButtons } from "@/components/BlockControls";

export function BlockTimer({ blockId, startedAt, minutes, logHref }: { blockId: string; startedAt: string; minutes: number; logHref: string }) {
  const [timeUp, setTimeUp] = useState(false);
  return (
    <div className="flex flex-col gap-8">
      <Countdown startedAt={startedAt} minutes={minutes} onFinished={() => setTimeUp(true)} />
      <p className="text-center text-sm text-ink-3">
        {timeUp ? "Time's up." : "Only this. Your phone will buzz when the block is over."}
      </p>
      <FinishBlockButtons blockId={blockId} timeUp={timeUp} logHref={logHref} />
    </div>
  );
}
