"use client";
/**
 * "Start 10 minutes" for a plan: a visible countdown, and at the end the same
 * two choices as the freeze protocol: log what moved, or go another 10.
 */
import { useState, useTransition } from "react";
import Link from "next/link";
import { startPlanTimer } from "@/lib/actions/plans";
import { callAction } from "@/components/callAction";
import { Countdown } from "@/components/Countdown";
import { Button, FormError, buttonStyles } from "@/components/ui";

export function PlanTimer({ planId, action, activeStartedAt }: { planId: string; action: string; activeStartedAt: string | null }) {
  const [startedAt, setStartedAt] = useState<string | null>(activeStartedAt);
  const [finished, setFinished] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const start = () =>
    startTransition(async () => {
      setError(null);
      const result = await callAction(() => startPlanTimer(planId));
      if (!result.ok) return setError(result.message);
      setFinished(false);
      setStartedAt(result.data.startedAt);
    });

  if (!startedAt) {
    return (
      <div className="flex flex-col gap-3">
        <Button onClick={start} disabled={pending} className="w-full">
          {pending ? "Starting…" : "Start 10 minutes"}
        </Button>
        <FormError message={error} />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-stretch gap-6 py-4">
      <Countdown key={startedAt} startedAt={startedAt} onFinished={() => setFinished(true)} />
      {finished ? (
        <div className="grid grid-cols-2 gap-2">
          <Link href={`/log?moved=${encodeURIComponent(action)}`} className={buttonStyles.primary}>
            Log it
          </Link>
          <Button variant="secondary" onClick={start} disabled={pending}>
            Another 10
          </Button>
        </div>
      ) : (
        <p className="text-center text-sm text-ink-3">Just this. Your phone will buzz when the ten minutes are up.</p>
      )}
      <FormError message={error} />
    </div>
  );
}
