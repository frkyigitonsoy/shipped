"use client";
/**
 * A 10:00 countdown (spec §9.4).
 *
 * It doesn't count down by subtracting a second every second. It computes
 * "end time minus now" each time it redraws. When the phone locks, JavaScript
 * timers pause; on unlock this still shows the right time, because the
 * end time never moved. (The "10 minutes done" push is sent by the server
 * anyway, so it arrives even if the app is closed.)
 */
import { useEffect, useState } from "react";

export function Countdown({ startedAt, minutes = 10, onFinished }: { startedAt: string; minutes?: number; onFinished?: () => void }) {
  const end = new Date(startedAt).getTime() + minutes * 60_000;
  // null until mounted: the server's clock and the phone's differ, so we only
  // render real numbers in the browser (avoids a "hydration mismatch").
  const [now, setNow] = useState<number | null>(null);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  const left = now === null ? minutes * 60_000 : Math.max(0, end - now);
  const finished = now !== null && left === 0;

  // Fire once, when `finished` flips to true. (onFinished is deliberately left
  // out of the dependency list, so a new callback each render doesn't re-fire it.)
  useEffect(() => {
    if (finished) onFinished?.();
  }, [finished]);

  const mm = Math.floor(left / 60_000);
  const ss = Math.floor((left % 60_000) / 1000);
  return (
    <p
      role="timer"
      aria-live="off"
      aria-label={finished ? "Time's up" : `${mm} minutes ${ss} seconds left`}
      className="tabular text-center font-serif text-[88px] font-light leading-none tracking-[-0.03em]"
    >
      {String(mm).padStart(2, "0")}:{String(ss).padStart(2, "0")}
    </p>
  );
}
