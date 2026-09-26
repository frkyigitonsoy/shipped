/**
 * / (Today, v2 §4.3). What matters right now, and nothing that judges:
 *   - the shipped count (the one number, and it only goes up),
 *   - the ramp line: level, floor, target, today's blocks (a quiet ✓ at the floor),
 *   - banners only when something needs you,
 *   - your tracks (up to your limit): the live item, its next step, "Start block",
 *   - today's if-then plans, in time order,
 *   - capture suggestions still waiting, as one plain line (no badge),
 *   - and, always within thumb's reach, "I'm stuck".
 */
import Link from "next/link";
import { StartBlockButton } from "@/components/BlockControls";
import { AddPlanButton, PlanRowActions } from "@/components/PlanControls";
import { rampFor, rampLine } from "@/lib/ramp";
import { isPastGate, liveItemIn } from "@/lib/rules";
import { dayBounds, formatInstant, localDate, localDayOfWeek, localTime, reviewWeekOf } from "@/lib/time";
import { loadActiveTracks, loadNextSteps } from "@/lib/tracks";
import { getViewer } from "@/lib/viewer";

export default async function TodayPage() {
  const viewer = await getViewer();
  const { supabase, settings, tz, now, today } = viewer;

  const { start, end } = dayBounds(today, tz);
  const [tracks, { count }, { data: items }, { count: loggedToday }, { data: plans }, { data: thisWeeksReview }, { data: blocks }, { data: pending }] =
    await Promise.all([
      loadActiveTracks(viewer),
      // head: true = "only count, don't send the rows".
      supabase.from("log_entries").select("*", { count: "exact", head: true }),
      supabase.from("items").select("id, track_id, status, title, cycle_ends_on, review_on").in("status", ["live", "parked"]),
      supabase.from("log_entries").select("*", { count: "exact", head: true }).eq("entry_date", today),
      // Today's plans: trigger_at between local midnight and the next (converted to UTC).
      supabase
        .from("plans")
        .select("id, trigger_at, trigger_place, action, done_at")
        .gte("trigger_at", start)
        .lt("trigger_at", end)
        .order("trigger_at"),
      supabase.from("reviews").select("completed_at").eq("week_start", reviewWeekOf(today)).maybeSingle(),
      // Today's blocks (the ramp counts completed ones) and any still running.
      supabase.from("blocks").select("id, started_at, planned_minutes, ended_at, completed").gte("started_at", start).lt("started_at", end),
      // Capture suggestions still waiting for a yes or no (oldest capture first).
      supabase.from("proposals").select("capture_id, created_at").eq("status", "pending").order("created_at"),
    ]);
  const shipped = count ?? 0;
  const betsById = new Map(tracks.map((t) => [t.id, t.runs_bets]));
  const all = (items ?? []).map((i) => ({ ...i, runs_bets: betsById.get(i.track_id) ?? false }));
  const activeIds = new Set(tracks.map((t) => t.id));
  const liveItems = all.filter((i) => i.status === "live" && activeIds.has(i.track_id));
  const nextSteps = await loadNextSteps(viewer, liveItems.map((i) => i.id));

  const completedToday = (blocks ?? []).filter((b) => b.completed).length;
  const ramp = rampFor(settings.ramp_level);
  const running = (blocks ?? []).find((b) => !b.ended_at && new Date(b.started_at).getTime() + b.planned_minutes * 60_000 > now.getTime());
  const waiting = (blocks ?? []).find((b) => !b.ended_at && b !== running);

  // --- Banners: only when relevant ---------------------------------------------
  const banners: { key: string; text: string; href: string; cta: string }[] = [];
  for (const bet of liveItems.filter((i) => isPastGate(i, today))) {
    banners.push({
      key: `gate-${bet.id}`,
      text: `“${bet.title}” reached its six-week gate. Nothing new can take its slot until you decide.`,
      href: `/tracks/${bet.id}/gate`,
      cta: "Continue or kill",
    });
  }
  // Parked items of archived tracks wait with their track (listed under Archived tracks).
  const dueParked = all.filter((i) => i.status === "parked" && activeIds.has(i.track_id) && i.review_on != null && i.review_on <= today);
  if (dueParked.length > 0) {
    banners.push({
      key: "parked",
      text: dueParked.length === 1 ? `“${dueParked[0]!.title}” is up for review.` : `${dueParked.length} parked items are up for review.`,
      href: "/tracks",
      cta: "Look at them",
    });
  }
  if (localDayOfWeek(now, tz) === settings.review_dow && !thisWeeksReview?.completed_at) {
    banners.push({ key: "review", text: "Weekly review day. Start with last week's priority.", href: "/review", cta: "Start" });
  }
  if (!loggedToday && localTime(now, tz) >= settings.evening_time.slice(0, 5)) {
    banners.push({ key: "evening", text: "Three lines before you close the day: what moved forward?", href: "/log", cta: "Write them" });
  }

  return (
    <>
      <header className="flex items-start justify-between gap-4 pb-4 pt-2">
        <div>
          <p className="text-sm text-ink-3">{formatInstant(now, tz, "EEEE d MMMM")}</p>
          <h1 className="font-serif text-[34px] leading-tight tracking-[-0.01em]">Today</h1>
        </div>
        {/* The one memorable element: a number that only goes up. */}
        <Link href="/log" className="text-right" aria-label={`${shipped} things shipped. Open the log.`}>
          <span className="tabular block font-serif text-[64px] font-light leading-[0.9] tracking-[-0.03em]">{shipped}</span>
          <span className="block text-sm text-ink-2">{shipped === 1 ? "thing shipped" : "things shipped"}</span>
        </Link>
      </header>

      <p className="tabular mb-6 text-sm text-ink-2">
        {rampLine(ramp.level, completedToday)}
        {completedToday >= ramp.floor ? (
          <span className="ml-1.5 text-calm" aria-label="floor reached">
            ✓
          </span>
        ) : null}
      </p>

      {running || waiting ? (
        <Link
          href={`/blocks/${(running ?? waiting)!.id}`}
          className="mb-6 flex items-center justify-between gap-4 rounded-lg border border-rule bg-paper-2 px-4 py-3"
        >
          <span className="text-[15px]">
            {running
              ? `Block running, until ${formatInstant(new Date(new Date(running.started_at).getTime() + running.planned_minutes * 60_000), tz, "HH:mm")}`
              : "A block's time is up. Finish it?"}
          </span>
          <span className="shrink-0 text-sm font-medium text-ink-2">Open →</span>
        </Link>
      ) : null}

      {banners.length > 0 ? (
        <div className="mb-6 flex flex-col gap-2">
          {banners.map((b) => (
            <Link key={b.key} href={b.href} className="flex items-center justify-between gap-4 rounded-lg border border-accent/35 bg-accent/5 px-4 py-3">
              <span className="text-[15px] leading-snug">{b.text}</span>
              <span className="shrink-0 text-sm font-medium text-accent">{b.cta} →</span>
            </Link>
          ))}
        </div>
      ) : null}

      <section aria-label="Tracks" className="border-t border-rule">
        {tracks.map((track) => {
          const live = liveItemIn(liveItems, track.id);
          const step = live ? nextSteps.get(live.id) : undefined;
          return (
            <div key={track.id} className="flex flex-col gap-2 border-b border-rule py-3">
              <Link href={live ? `/items/${live.id}` : `/tracks?add=${track.id}`} className="flex items-center justify-between gap-4">
                <span className="flex min-w-0 flex-col">
                  <span className="text-sm text-ink-3">{track.name}</span>
                  {live ? (
                    <span className="text-[17px] font-medium leading-snug">{live.title}</span>
                  ) : (
                    <span className="text-[17px] text-ink-3">Choose one</span>
                  )}
                  {live && step?.next ? (
                    <span className="text-[15px] leading-snug text-ink-2">
                      Next: {step.next.text}
                      {step.more > 0 ? <span className="text-ink-3"> · +{step.more} more</span> : null}
                    </span>
                  ) : null}
                </span>
                <span aria-hidden className="text-ink-3">›</span>
              </Link>
              {live ? (
                <div>
                  <StartBlockButton trackId={track.id} itemId={live.id} label={live.title} />
                </div>
              ) : null}
            </div>
          );
        })}
      </section>

      {(pending ?? []).length > 0 ? (
        <p className="pt-6 text-[15px]">
          <Link href={`/capture/${pending![0]!.capture_id}`} className="inline-flex min-h-11 items-center text-ink-2 underline underline-offset-4">
            {pending!.length === 1 ? "1 suggestion waiting" : `${pending!.length} suggestions waiting`}
          </Link>
        </p>
      ) : null}

      <section aria-label="Today's plans" className="pt-8">
        <h2 className="mb-3 text-[15px] font-semibold">Today&apos;s plans</h2>
        {(plans ?? []).length === 0 ? (
          <p className="mb-2 text-ink-2">No plan for today yet. Two minutes now saves an hour of drifting later.</p>
        ) : (
          <ul className="mb-2 flex flex-col divide-y divide-rule border-y border-rule">
            {(plans ?? []).map((p) => (
              <li key={p.id} className={p.done_at ? "flex flex-col gap-2 py-3 opacity-60" : "flex flex-col gap-2 py-3"}>
                <Link href={`/plans/${p.id}`} className="flex flex-col">
                  <span className="tabular text-sm text-ink-3">
                    If {formatInstant(p.trigger_at, tz, "HH:mm")}
                    {p.trigger_place ? ` ${p.trigger_place}` : ""},
                  </span>
                  <span className="text-[17px] leading-snug">then I {p.action.replace(/[.!\s]+$/, "")}.</span>
                </Link>
                <PlanRowActions planId={p.id} done={p.done_at !== null} />
              </li>
            ))}
          </ul>
        )}
        <AddPlanButton defaults={nextFullHour(now, tz)} items={liveItems.map((i) => ({ id: i.id, title: i.title }))} today={today} />
      </section>

      <p className="pt-6 text-sm">
        <Link href="/review" className="inline-flex min-h-11 items-center text-ink-2 underline underline-offset-4">
          Weekly review
        </Link>
      </p>

      {/* Always visible (spec §9.1): pinned just above the tab bar, never scrolled away. */}
      <div className="h-20" aria-hidden />
      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-10 mx-auto max-w-xl px-5 pb-3">
        <Link
          href="/stuck"
          className="flex min-h-14 w-full items-center justify-center rounded-xl border border-ink/15 bg-paper-2 text-[17px] font-medium text-ink shadow-[0_-8px_24px_-12px_rgb(0_0_0/0.25)] active:bg-rule"
        >
          I&apos;m stuck
        </Link>
      </div>
    </>
  );
}

/**
 * A sensible default for a new plan: the next full hour, e.g. 14:00 if it's 13:20.
 * At 23:20 that's 00:00 *tomorrow*, so the date comes from the same instant.
 */
function nextFullHour(now: Date, tz: string): { date: string; time: string } {
  const inAnHour = new Date(now.getTime() + 60 * 60_000);
  return { date: localDate(inAnHour, tz), time: `${formatInstant(inAnHour, tz, "HH")}:00` };
}
