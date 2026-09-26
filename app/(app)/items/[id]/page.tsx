/**
 * /items/[id]: one item, with its steps (v2 §4.2). The full ordered list lives
 * here; everywhere else shows only the next undone step.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ProceedPanel, SplitItem } from "@/components/ItemCoach";
import { StepList } from "@/components/StepList";
import type { ProceedDraft } from "@/lib/actions/coach";
import { isPastGate } from "@/lib/rules";
import { daysBetween, formatInstant, formatLocalDate, localDate } from "@/lib/time";
import { getViewer } from "@/lib/viewer";

export const metadata: Metadata = { title: "Item" };
// "How should I proceed?" may take up to 45 seconds (v2 §5).
export const maxDuration = 60;

const STATUS_LABEL = { live: "Live", parked: "Parked", retired: "Retired", done: "Done" } as const;

export default async function ItemPage({ params }: PageProps<"/items/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const viewer = await getViewer();
  const { supabase, tz, now, today } = viewer;

  const [{ data: item }, { data: steps }, { data: draftRow }] = await Promise.all([
    supabase
      .from("items")
      .select("id, track_id, status, title, why, gates, cycle_ends_on, park_reason, review_on, lesson, tracks(name, runs_bets)")
      .eq("id", id)
      .maybeSingle(),
    supabase.from("steps").select("id, text, done_at, source, position").eq("item_id", id).order("position").order("created_at"),
    supabase
      .from("ai_drafts")
      .select("id, content, created_at")
      .eq("kind", "proceed")
      .eq("ref_id", id)
      .is("dismissed_at", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  const draft = draftRow ? ({ ...(draftRow.content as object), id: draftRow.id, created_at: draftRow.created_at } as ProceedDraft) : null;
  if (!item) notFound();

  const runsBets = item.tracks?.runs_bets ?? false;
  const inAnHour = new Date(now.getTime() + 60 * 60_000);
  const planDefaults = { date: localDate(inAnHour, tz), time: `${formatInstant(inAnHour, tz, "HH")}:00` };

  return (
    <>
      <Link href={`/tracks#${item.track_id}`} className="inline-flex min-h-11 items-center text-sm text-ink-2">
        ‹ {item.tracks?.name ?? "Tracks"}
      </Link>
      <header className="pb-6 pt-2">
        <p className="text-sm text-ink-3">
          {STATUS_LABEL[item.status]}
          {item.status === "parked" && item.review_on ? ` · review ${formatLocalDate(item.review_on, "d MMM")}` : ""}
        </p>
        <h1 className="font-serif text-[30px] leading-tight">{item.title}</h1>
        {item.why ? <p className="mt-1 text-ink-2">{item.why}</p> : null}
        {item.status === "parked" && item.park_reason ? <p className="mt-1 text-sm text-ink-2">Parked: {item.park_reason}</p> : null}
        {item.status === "retired" && item.lesson ? <p className="mt-1 text-sm text-ink-2">Lesson: {item.lesson}</p> : null}
      </header>

      {runsBets && item.status === "live" && item.cycle_ends_on ? (
        <section className="mb-6 rounded-lg border border-rule px-4 py-3 text-sm text-ink-2">
          {isPastGate({ ...item, runs_bets: true }, today) ? (
            <Link href={`/tracks/${item.id}/gate`} className="font-medium text-accent">
              Gate review due →
            </Link>
          ) : (
            <>
              Gate on {formatLocalDate(item.cycle_ends_on)} · <span className="tabular">{daysBetween(today, item.cycle_ends_on)}</span> days to go
            </>
          )}
          {item.gates ? <p className="mt-2 whitespace-pre-line text-ink">{item.gates}</p> : null}
        </section>
      ) : null}

      <section aria-label="Steps" className="pb-8">
        <h2 className="mb-3 text-[15px] font-semibold">Steps</h2>
        <StepList itemId={item.id} steps={steps ?? []} planDefaults={planDefaults} today={today} />
      </section>

      {item.status === "live" || item.status === "parked" ? (
        <section aria-label="Help" className="flex flex-col gap-3 border-t border-rule pb-8 pt-4">
          <SplitItem itemId={item.id} />
          <ProceedPanel itemId={item.id} initial={draft} planDefaults={planDefaults} today={today} />
        </section>
      ) : null}
    </>
  );
}
