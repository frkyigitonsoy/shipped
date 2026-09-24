/**
 * /stuck: the freeze protocol (spec §9.4).
 *
 * If you left mid-timer (or came back by tapping the "10 minutes done"
 * notification), we pick the session back up: the latest unfinished stuck
 * event from the last few hours, and its latest timer.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { TIMER_MINUTES } from "@/lib/schedule";
import { getViewer } from "@/lib/viewer";
import { StuckFlow } from "./StuckFlow";

export const metadata: Metadata = { title: "I'm stuck" };

/** Sessions older than this are over; opening /stuck starts a fresh one. */
const RESUME_WINDOW_MS = 3 * 60 * 60 * 1000;

export default async function StuckPage() {
  const { supabase, settings, now } = await getViewer();

  const { data: event } = await supabase
    .from("stuck_events")
    .select("id, tiny_step, started_at")
    .is("finished", null)
    .gte("started_at", new Date(now.getTime() - RESUME_WINDOW_MS).toISOString())
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  let active: { id: string; startedAt: string; tinyStep: string } | null = null;
  if (event) {
    // Its most recent timer ("another 10" adds new ones). The timer's start is fire_at minus 10 minutes.
    const { data: timer } = await supabase
      .from("notifications")
      .select("fire_at")
      .like("dedupe_key", `stuck_timer:${event.id}:%`)
      .order("fire_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (timer) {
      const startedAt = new Date(new Date(timer.fire_at).getTime() - TIMER_MINUTES * 60_000).toISOString();
      active = { id: event.id, startedAt, tinyStep: event.tiny_step };
    }
  }

  return (
    <>
      <Link href="/" className="inline-flex min-h-11 items-center text-sm text-ink-2">
        ‹ Today
      </Link>
      <StuckFlow forgiveness={settings.forgiveness_line} active={active} />
    </>
  );
}
