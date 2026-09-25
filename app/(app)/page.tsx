/**
 * / (Today, spec §9.1). What matters right now, and nothing that judges:
 *   - the shipped count (the one number, and it only goes up),
 *   - banners only when something needs you,
 *   - the three track slots,
 *   - today's if-then plans, in time order,
 *   - and, always within thumb's reach, "I'm stuck".
 */
import Link from "next/link";
import { AddPlanButton, PlanRowActions } from "@/components/PlanControls";
import { TRACK_LABELS, TRACKS, isPastGate, liveItemIn } from "@/lib/rules";
import { dayBounds, formatInstant, localDate, localDayOfWeek, localTime, reviewWeekOf } from "@/lib/time";
import { getViewer } from "@/lib/viewer";

export default async function TodayPage() {
  const { supabase, settings, tz, now, today } = await getViewer();

  const { start, end } = dayBounds(today, tz);
  const [{ count }, { data: items }, { count: loggedToday }, { data: plans }, { data: thisWeeksReview }] = await Promise.all([
    // head: true = "only count, don't send the rows".
    supabase.from("log_entries").select("*", { count: "exact", head: true }),
    supabase.from("items").select("id, track, status, title, cycle_ends_on, review_on").in("status", ["live", "parked"]),
    supabase.from("log_entries").select("*", { count: "exact", head: true }).eq("entry_date", today),
    // Today's plans: trigger_at between local midnight and the next (converted to UTC).
    supabase
      .from("plans")
      .select("id, trigger_at, trigger_place, action, done_at")
      .gte("trigger_at", start)
      .lt("trigger_at", end)
      .order("trigger_at"),
    supabase.from("reviews").select("completed_at").eq("week_start", reviewWeekOf(today)).maybeSingle(),
  ]);
  const shipped = count ?? 0;
  const all = items ?? [];

  // --- Banners: only when relevant (spec §9.1) --------------------------------
  const banners: { key: string; text: string; href: string; cta: string }[] = [];
  const bet = liveItemIn(all, "build");
  if (bet && isPastGate(bet, today)) {
    banners.push({
      key: "gate",
      text: `“${bet.title}” reached its six-week gate. Nothing new can take the build slot until you decide.`,
      href: `/tracks/${bet.id}/gate`,
      cta: "Continue or kill",
    });
  }
  const dueParked = all.filter((i) => i.status === "parked" && i.review_on != null && i.review_on <= today);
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
      <header className="flex items-start justify-between gap-4 pb-6 pt-2">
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
        {TRACKS.map((track) => {
          const live = liveItemIn(all, track);
          return (
            <Link
              key={track}
              href={live ? `/tracks#${track}` : `/tracks?add=${track}`}
              className="flex min-h-16 items-center justify-between gap-4 border-b border-rule py-3"
            >
              <span className="flex flex-col">
                <span className="text-sm text-ink-3">{TRACK_LABELS[track]}</span>
                {live ? (
                  <span className="text-[17px] font-medium leading-snug">{live.title}</span>
                ) : (
                  <span className="text-[17px] text-ink-3">Choose one</span>
                )}
              </span>
              <span aria-hidden className="text-ink-3">›</span>
            </Link>
          );
        })}
      </section>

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
        <AddPlanButton
          defaults={nextFullHour(now, tz)}
          items={all.filter((i) => i.status === "live").map((i) => ({ id: i.id, title: i.title }))}
          today={today}
        />
      </section>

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
