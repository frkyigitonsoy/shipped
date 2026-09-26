/**
 * /stuck: the freeze protocol (spec §9.4).
 *
 * Normally it starts fresh at "What's going on?". It picks an earlier session
 * back up only when that makes sense:
 *   - its timer is still counting down (you left mid-timer), or
 *   - you arrived by tapping that session's "10 minutes done" push
 *     (/stuck?resume=<id>), which should offer "Log it" / "Another 10".
 */
import type { Metadata } from "next";
import Link from "next/link";
import { TIMER_MINUTES, TIMER_RESUME_MS } from "@/lib/schedule";
import { getViewer } from "@/lib/viewer";
import { StuckFlow } from "./StuckFlow";

export const metadata: Metadata = { title: "I'm stuck" };

/** Sessions older than this are over; opening /stuck starts a fresh one. */
const RESUME_WINDOW_MS = 3 * 60 * 60 * 1000;

export default async function StuckPage({ searchParams }: PageProps<"/stuck">) {
  const { supabase, settings, now } = await getViewer();
  const { resume } = await searchParams;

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
    const endsAt = timer ? new Date(timer.fire_at).getTime() : 0;
    const running = endsAt > now.getTime();
    const cameFromItsPush = resume === event.id && endsAt > now.getTime() - TIMER_RESUME_MS;
    if (timer && (running || cameFromItsPush)) {
      const startedAt = new Date(endsAt - TIMER_MINUTES * 60_000).toISOString();
      active = { id: event.id, startedAt, tinyStep: event.tiny_step };
    }
  }

  const { data: live } = await supabase.from("items").select("id, title, tracks(name, status)").eq("status", "live");
  const items = (live ?? [])
    .filter((i) => i.tracks?.status === "active")
    .map((i) => ({ id: i.id, title: i.title, track: i.tracks?.name ?? "" }));

  return (
    <>
      <Link href="/" className="inline-flex min-h-11 items-center text-sm text-ink-2">
        ‹ Today
      </Link>
      <StuckFlow forgiveness={settings.forgiveness_line} active={active} items={items} />
    </>
  );
}
