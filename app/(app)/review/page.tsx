/**
 * /review: the weekly review (spec §9.5), one step per screen.
 * The URL carries where you are: /review?week=2026-09-21&step=3. Each step
 * saves before moving on, so you can stop and come back.
 */
import type { Metadata } from "next";
import Link from "next/link";
import type { Woop } from "@/lib/actions/review";
import type { ReviewDraft } from "@/lib/actions/reviewCopilot";
import { patternsAllowed, SUFFICIENCY_MESSAGE } from "@/lib/review/copilot";
import { loadWeekStats } from "@/lib/review/stats";
import { rampFor } from "@/lib/ramp";
import { isPastGate, liveItemIn } from "@/lib/rules";
import { loadActiveTracks } from "@/lib/tracks";
import { planSentence } from "@/lib/schedule";
import { addDays, formatLocalDate, localDate, localTime, reviewWeekOf } from "@/lib/time";
import { getViewer } from "@/lib/viewer";
import { Field, Input, Textarea, buttonStyles } from "@/components/ui";
import { LiveItemActions, ParkedItemActions } from "../tracks/ItemControls";
import { DraftPanel } from "./DraftPanel";
import { ReviewStepForm } from "./ReviewStepForm";

export const metadata: Metadata = { title: "Weekly review" };
// The copilot draft (SMART) may take up to 45 seconds (v2 §5).
export const maxDuration = 60;

const STEPS = ["Last week's priority", "Shipped this week", "Evidence", "WOOP per track", "Decisions", "The ramp", "Finish"] as const;

/** The numbers shown at the top of the review (and when there's too little data for patterns). */
const HEADLINE_KEYS = [
  "blocks.completed.total",
  "blocks.floor_hit_weekdays",
  "steps.completed",
  "log.entries",
  "plans.scheduled",
  "plans.completed",
  "stuck.total",
  "items.created",
];

export default async function ReviewPage({ searchParams }: PageProps<"/review">) {
  const viewer = await getViewer();
  const { supabase, settings, tz, today } = viewer;
  const params = await searchParams;

  // Which week this review is about: a Sunday review covers the week ending
  // today; a review early in the week looks back (lib/time.ts, reviewWeekOf).
  const thisWeek = reviewWeekOf(today);
  const lastWeek = addDays(thisWeek, -7);
  const week = params.week === lastWeek ? lastWeek : thisWeek;
  const requested = Number(params.step);
  const step = Number.isInteger(requested) && requested >= 1 && requested <= STEPS.length ? requested : 1;
  const href = (s: number) => `/review?week=${week}&step=${s}`;

  const [{ data: review }, { data: previousReview }] = await Promise.all([
    supabase.from("reviews").select("*").eq("week_start", week).maybeSingle(),
    supabase.from("reviews").select("woop, completed_at").eq("week_start", addDays(week, -7)).maybeSingle(),
  ]);
  const woop = (review?.woop as Woop | null) ?? {};

  // The copilot's latest draft for this week, if not discarded.
  const { data: draftRow } = review
    ? await supabase
        .from("ai_drafts")
        .select("id, content")
        .eq("kind", "review")
        .eq("ref_id", review.id)
        .is("dismissed_at", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle()
    : { data: null };
  const draft = draftRow ? ({ ...(draftRow.content as object), id: draftRow.id } as ReviewDraft) : null;

  // Finished (or just finished): a calm summary instead of the wizard.
  if (params.done === "1" || (review?.completed_at && !params.step)) {
    return <ReviewDone week={week} woop={woop} />;
  }

  const header = (
    <header className="pb-6 pt-2">
      <p className="text-sm text-ink-3">
        Week of {formatLocalDate(week, "d MMM")} · Step {step} of {STEPS.length}
      </p>
      <h1 className="font-serif text-[30px] leading-tight">{STEPS[step - 1]}</h1>
      {step === 1 && week === thisWeek && !previousReview?.completed_at && today <= addDays(thisWeek, 8) ? (
        <Link href={`/review?week=${lastWeek}&step=1`} className="mt-1 inline-flex min-h-11 items-center text-sm text-ink-2 underline underline-offset-4">
          Review the week before instead
        </Link>
      ) : null}
    </header>
  );

  // --- Step 1: last week's priority --------------------------------------------------------
  if (step === 1) {
    const prevWoop = (previousReview?.woop as Woop | null) ?? {};
    const planIds = Object.values(prevWoop).map((w) => w?.plan_id).filter((id): id is string => Boolean(id));
    const { data: plans } = planIds.length
      ? await supabase.from("plans").select("id, trigger_at, trigger_place, action, done_at").in("id", planIds)
      : { data: [] };

    return (
      <>
        {header}
        <DraftPanelFor week={week} viewer={viewer} draft={draft && "summary" in draft ? draft : null} />
        <ReviewStepForm week={week} step={1} backHref={null}>
          {plans && plans.length > 0 ? (
            <ul className="flex flex-col gap-2">
              {plans.map((p) => (
                <li key={p.id} className="rounded-lg border border-rule px-4 py-3 text-[15px]">
                  {planSentence(p, tz)} {p.done_at ? <span className="text-calm">· done</span> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-ink-2">No plans were set in last week&apos;s review. That&apos;s fine: start from wherever you are.</p>
          )}
          <Field label="What did you do about it?" htmlFor="last_priority_note" hint="Any answer is fine, including “nothing”.">
            <Textarea id="last_priority_note" name="last_priority_note" required rows={4} defaultValue={review?.last_priority_note ?? ""} />
          </Field>
        </ReviewStepForm>
      </>
    );
  }

  // --- Step 2: shipped this week (read-only) ----------------------------------------------
  if (step === 2) {
    const { data: entries } = await supabase
      .from("log_entries")
      .select("id, entry_date, moved_forward")
      .gte("entry_date", week)
      .lte("entry_date", addDays(week, 6))
      .order("entry_date");
    return (
      <>
        {header}
        <ReviewStepForm week={week} step={2} backHref={href(1)}>
          <p className="tabular text-ink-2">
            {entries?.length ?? 0} {entries?.length === 1 ? "entry" : "entries"} this week.
          </p>
          <ul className="flex flex-col gap-3">
            {(entries ?? []).map((e) => (
              <li key={e.id} className="grid grid-cols-[3rem_1fr] gap-3">
                <span className="text-sm text-ink-3">{formatLocalDate(e.entry_date, "EEE")}</span>
                <span>{e.moved_forward}</span>
              </li>
            ))}
          </ul>
        </ReviewStepForm>
      </>
    );
  }

  // --- Step 3: evidence ----------------------------------------------------------------------
  if (step === 3) {
    return (
      <>
        {header}
        <ReviewStepForm week={week} step={3} backHref={href(2)}>
          <Field label="What did you learn or find out that changed anything?" htmlFor="evidence" hint="Evidence over eureka: what happened, not what you hoped.">
            <Textarea id="evidence" name="evidence" rows={5} defaultValue={review?.evidence ?? ""} />
          </Field>
        </ReviewStepForm>
      </>
    );
  }

  // --- Step 4: WOOP per track with a live item ---------------------------------------------
  if (step === 4) {
    const [{ data: items }, tracks] = await Promise.all([
      supabase.from("items").select("id, track_id, status, title").eq("status", "live"),
      loadActiveTracks({ supabase }),
    ]);
    const planIds = Object.values(woop).map((w) => w?.plan_id).filter((id): id is string => Boolean(id));
    const { data: plans } = planIds.length
      ? await supabase.from("plans").select("id, trigger_at, trigger_place, action").in("id", planIds)
      : { data: [] };
    const planById = new Map((plans ?? []).map((p) => [p.id, p]));
    const defaultDate = addDays(today, 1);
    const defaultTime = settings.morning_time.slice(0, 5);

    return (
      <>
        {header}
        <ReviewStepForm week={week} step={4} backHref={href(3)}>
          <p className="text-[15px] leading-relaxed text-ink-2">
            For each live item: the <b>W</b>ish, the best <b>O</b>utcome, the main <b>O</b>bstacle inside you, then the <b>P</b>lan, an if-then
            for next week.
          </p>
          {tracks.map(({ id: track, name }) => {
            const item = liveItemIn(items ?? [], track);
            if (!item) return null;
            const w = woop[track];
            const plan = w?.plan_id ? planById.get(w.plan_id) : undefined;
            const f = (name: string) => `${track}_${name}`;
            return (
              <fieldset key={track} className="flex flex-col gap-3 border-t border-rule pt-4">
                <legend className="pb-2">
                  <span className="text-sm text-ink-3">{name}</span>
                  <span className="block font-serif text-xl">{item.title}</span>
                </legend>
                <input type="hidden" name={f("present")} value="1" />
                <input type="hidden" name={f("item_id")} value={item.id} />
                <Field label="Wish" htmlFor={f("wish")}>
                  <Textarea id={f("wish")} name={f("wish")} required rows={2} defaultValue={w?.wish ?? ""} />
                </Field>
                <Field label="Best outcome" htmlFor={f("outcome")}>
                  <Textarea id={f("outcome")} name={f("outcome")} required rows={2} defaultValue={w?.outcome ?? ""} />
                </Field>
                <Field label="Main obstacle (inside you)" htmlFor={f("obstacle")}>
                  <Textarea id={f("obstacle")} name={f("obstacle")} required rows={2} defaultValue={w?.obstacle ?? ""} />
                </Field>
                <p className="pt-1 text-sm font-medium text-ink-2">Plan: if…</p>
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Day" htmlFor={f("plan_date")}>
                    <Input id={f("plan_date")} name={f("plan_date")} type="date" required min={today} defaultValue={plan ? localDate(new Date(plan.trigger_at), tz) : defaultDate} />
                  </Field>
                  <Field label="Time" htmlFor={f("plan_time")}>
                    <Input id={f("plan_time")} name={f("plan_time")} type="time" required defaultValue={plan ? localTime(new Date(plan.trigger_at), tz) : defaultTime} />
                  </Field>
                </div>
                <Field label="Where (optional)" htmlFor={f("plan_place")}>
                  <Input id={f("plan_place")} name={f("plan_place")} defaultValue={plan?.trigger_place ?? ""} placeholder="at my desk" />
                </Field>
                <Field label="…then I" htmlFor={f("plan_action")} hint="The exact first action, at least four words.">
                  <Textarea id={f("plan_action")} name={f("plan_action")} required rows={2} defaultValue={plan?.action ?? ""} />
                </Field>
              </fieldset>
            );
          })}
          {!(items ?? []).length ? (
            <p className="text-ink-2">
              Nothing is live yet, so there&apos;s nothing to plan per track. <Link href="/tracks" className="underline">Choose one in Tracks</Link>, or go on.
            </p>
          ) : null}
        </ReviewStepForm>
      </>
    );
  }

  // --- Step 5: decisions ---------------------------------------------------------------------
  if (step === 5) {
    const { data: items } = await supabase
      .from("items")
      .select("id, track_id, status, title, gates, park_reason, review_on, cycle_ends_on, tracks(name, runs_bets, status)")
      .in("status", ["live", "parked"]);
    const all = (items ?? []).map(({ tracks, ...i }) => ({ ...i, trackName: tracks?.name ?? "", runs_bets: tracks?.runs_bets ?? false, trackActive: tracks?.status === "active" }));
    const live = all.filter((i) => i.status === "live");
    const dueParked = all.filter((i) => i.status === "parked" && i.trackActive && i.review_on !== null && i.review_on <= today);

    return (
      <>
        {header}
        {/* Item decisions happen right here, each with its own small form. They sit
            outside the step's form because HTML doesn't allow a form inside a form. */}
        <section className="mb-6 flex flex-col gap-4">
          <h2 className="text-[15px] font-semibold">Promote, park or retire anything?</h2>
          {live.map((i) => (
            <div key={i.id} className="flex flex-col gap-2 border-t border-rule pt-3">
              <p>
                <span className="text-sm text-ink-3">{i.trackName} · live</span>
                <span className="block font-medium">{i.title}</span>
              </p>
              <LiveItemActions item={{ id: i.id, title: i.title }} today={today} pastGate={isPastGate(i, today)} gateReturn={href(5)} />
            </div>
          ))}
          {dueParked.length > 0 ? <h3 className="pt-2 text-sm font-medium text-accent">Parked and up for review</h3> : null}
          {dueParked.map((i) => {
            const occupant = liveItemIn(live, i.track_id);
            return (
              <div key={i.id} className="flex flex-col gap-2 border-t border-rule pt-3">
                <p>
                  <span className="text-sm text-ink-3">{i.trackName} · parked since: {i.park_reason}</span>
                  <span className="block font-medium">{i.title}</span>
                </p>
                <ParkedItemActions
                  item={{ id: i.id, title: i.title }}
                  occupant={occupant ? { id: occupant.id, title: occupant.title, pastGate: isPastGate(occupant, today) } : null}
                  today={today}
                  due
                  reason={i.park_reason}
                  gateReturn={href(5)}
                  needsGates={i.runs_bets && !i.gates?.trim()}
                />
              </div>
            );
          })}
          {live.length === 0 && dueParked.length === 0 ? <p className="text-ink-2">Nothing live and nothing waiting for review.</p> : null}
        </section>
        <ReviewStepForm week={week} step={5} backHref={href(4)}>
          <Field label="Decisions, in your words (optional)" htmlFor="decisions">
            <Textarea id="decisions" name="decisions" rows={3} defaultValue={review?.decisions ?? ""} />
          </Field>
        </ReviewStepForm>
      </>
    );
  }

  // --- Step 6: the ramp (v2 §8.3) ------------------------------------------------------------
  if (step === 6) {
    // If this review already levelled up, show the facts for the level it started from,
    // so going back to this step can keep the decision instead of undoing it.
    const baseLevel = review?.ramp_decision === "level_up" ? Math.max(1, settings.ramp_level - 1) : settings.ramp_level;
    const stats = await loadWeekStats(supabase, { userId: viewer.userId, tz, rampLevel: baseLevel, today }, week);
    const { level, floor, target } = rampFor(baseLevel);
    const chosen = review?.ramp_decision ?? (stats.ramp.eligible ? null : "stay");
    return (
      <>
        {header}
        <ReviewStepForm week={week} step={6} backHref={href(5)}>
          <p className="text-ink-2">
            Level {level}: floor {floor}, target {target} blocks a weekday. Weekends never count.
          </p>
          <ul className="flex flex-col divide-y divide-rule border-y border-rule">
            {stats.days
              .filter((d) => d.weekday)
              .map((d) => (
                <li key={d.date} className="flex items-center justify-between py-2 text-[15px]">
                  <span>{formatLocalDate(d.date, "EEE d MMM")}</span>
                  <span className="tabular text-ink-2">
                    {d.completed} {d.completed === 1 ? "block" : "blocks"}
                    {d.hit ? <span className="ml-1.5 text-calm">✓</span> : null}
                  </span>
                </li>
              ))}
          </ul>
          <p className="text-[15px]">
            {stats.ramp.nextLevel === null
              ? "You're at the top level."
              : stats.ramp.eligible
                ? `The floor was hit on ${stats.ramp.hits} of the last 5 weekdays. Level ${stats.ramp.nextLevel} is open to you, if you want it.`
                : "Stay here for now, or level up if it feels right. Your call."}
          </p>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="sr-only">Level up or stay</legend>
            {stats.ramp.nextLevel !== null || chosen === "level_up" ? (
              <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-lg border border-rule text-[15px] has-[:checked]:border-ink-2 has-[:checked]:bg-paper-2 has-[:checked]:font-medium">
                <input type="radio" name="ramp_decision" value="level_up" defaultChecked={chosen === "level_up"} required className="sr-only" />
                Level up
              </label>
            ) : null}
            <label className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-lg border border-rule text-[15px] has-[:checked]:border-ink-2 has-[:checked]:bg-paper-2 has-[:checked]:font-medium">
              <input type="radio" name="ramp_decision" value="stay" defaultChecked={chosen === "stay"} required className="sr-only" />
              Stay
            </label>
          </fieldset>
        </ReviewStepForm>
      </>
    );
  }

  // --- Step 7: finish, with the partner email ------------------------------------------------
  const emailDraft = draft?.partner_email_final ?? (draft && "partner_email" in draft ? draft.partner_email : "") ?? "";
  return (
    <>
      {header}
      <ReviewStepForm week={week} step={7} backHref={href(6)} nextLabel="Finish the review">
        {settings.partner_email ? (
          <Field
            label={`Your email to ${settings.partner_name || "your partner"}`}
            htmlFor="partner_email"
            hint="Sent on Sunday evening once you finish. Leave it empty to send the standard summary."
          >
            <Textarea id="partner_email" name="partner_email" rows={8} defaultValue={emailDraft} />
          </Field>
        ) : (
          <p className="text-ink-2">No accountability partner set (Settings), so no email goes out.</p>
        )}
        <p className="text-ink-2">That&apos;s the week. Finishing stamps it as done.</p>
      </ReviewStepForm>
    </>
  );
}

async function DraftPanelFor({ week, viewer, draft }: { week: string; viewer: Awaited<ReturnType<typeof getViewer>>; draft: ReviewDraft | null }) {
  const stats = await loadWeekStats(
    viewer.supabase,
    { userId: viewer.userId, tz: viewer.tz, rampLevel: viewer.settings.ramp_level, today: viewer.today },
    week,
  );
  const facts = HEADLINE_KEYS.filter((k) => k in stats.keys).map((k) => ({ key: k, label: stats.labels[k]!, value: stats.keys[k]! }));
  return (
    <DraftPanel
      key={week}
      week={week}
      initial={draft}
      facts={facts}
      labels={stats.labels}
      sufficiency={patternsAllowed(stats) ? null : SUFFICIENCY_MESSAGE}
    />
  );
}

async function ReviewDone({ week, woop }: { week: string; woop: Woop }) {
  const { supabase, tz } = await getViewer();
  const planIds = Object.values(woop).map((w) => w?.plan_id).filter((id): id is string => Boolean(id));
  const { data: plans } = planIds.length
    ? await supabase.from("plans").select("id, trigger_at, trigger_place, action").in("id", planIds).order("trigger_at")
    : { data: [] };
  return (
    <>
      <header className="pb-6 pt-2">
        <p className="text-sm text-ink-3">Week of {formatLocalDate(week, "d MMM")}</p>
        <h1 className="font-serif text-[30px] leading-tight">Review done.</h1>
      </header>
      {plans && plans.length > 0 ? (
        <section className="mb-6">
          <h2 className="mb-2 text-[15px] font-semibold">Next week&apos;s plans</h2>
          <ul className="flex flex-col gap-2">
            {plans.map((p) => (
              <li key={p.id} className="rounded-lg border border-rule px-4 py-3 text-[15px]">
                <span className="text-ink-3">{formatLocalDate(localDate(new Date(p.trigger_at), tz), "EEE")} · </span>
                {planSentence(p, tz)}
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-ink-3">Each one will remind you at its time.</p>
        </section>
      ) : null}
      <div className="grid grid-cols-2 gap-2">
        <Link href="/" className={buttonStyles.primary}>
          Back to Today
        </Link>
        <Link href={`/review?week=${week}&step=1`} className={buttonStyles.secondary}>
          Edit answers
        </Link>
      </div>
    </>
  );
}
