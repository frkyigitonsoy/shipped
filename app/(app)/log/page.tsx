/**
 * /log (spec §9.3): write today's three lines, and read past entries grouped by
 * week. Each week shows a plain count, never compared with other weeks: no
 * streaks, no "down from last week" (spec §1 non-goals).
 */
import type { Metadata } from "next";
import { PageHeader } from "@/components/ui";
import { addDays, formatLocalDate, mondayOf } from "@/lib/time";
import { getViewer } from "@/lib/viewer";
import { LogForm } from "./LogForm";

export const metadata: Metadata = { title: "Log" };

/** How many entries the history shows (the total on Today counts them all). */
const SHOWN_ENTRIES = 300;

export default async function LogPage({ searchParams }: PageProps<"/log">) {
  const { supabase, today } = await getViewer();
  const params = await searchParams;
  // The freeze protocol's "Log it" sends the 10-minute step here as a starting point.
  const prefill = typeof params.moved === "string" ? params.moved.slice(0, 1000) : undefined;
  // A finished step or block also says which item it was for.
  const prefillItem = typeof params.item === "string" && /^[0-9a-f-]{36}$/i.test(params.item) ? params.item : undefined;

  const [{ data: entries }, { data: items }] = await Promise.all([
    supabase
      .from("log_entries")
      .select("id, entry_date, moved_forward, learned, first_step, items(title, tracks(name))")
      .order("entry_date", { ascending: false })
      .order("created_at", { ascending: false })
      // One more than we show: if it comes back, the oldest week was cut off (see below).
      .limit(SHOWN_ENTRIES + 1),
    supabase.from("items").select("id, title").eq("status", "live").order("title"),
  ]);

  // Group by the Monday of each entry's week (weeks run Monday to Sunday).
  // The query returns newest first, and a Map keeps insertion order, so the
  // weeks come out newest first too.
  const weeks = new Map<string, NonNullable<typeof entries>>();
  const truncated = (entries?.length ?? 0) > SHOWN_ENTRIES;
  for (const e of (entries ?? []).slice(0, SHOWN_ENTRIES)) {
    const monday = mondayOf(e.entry_date);
    weeks.set(monday, [...(weeks.get(monday) ?? []), e]);
  }
  // Never show a week with a wrong (partial) count: drop the oldest one if the list was cut off.
  if (truncated && weeks.size > 1) weeks.delete([...weeks.keys()].at(-1)!);
  const thisWeek = mondayOf(today);

  return (
    <>
      <PageHeader title="Log" subtitle="Three lines: what moved, what you learned, what's next." />
      <LogForm items={items ?? []} prefill={prefill} prefillItem={prefillItem} />

      <div className="mt-10">
        {weeks.size === 0 ? (
          <p className="border-t border-rule pt-5 text-ink-2">Your entries will collect here, week by week.</p>
        ) : (
          [...weeks.entries()].map(([monday, list]) => (
            <section key={monday} className="border-t border-rule pb-6 pt-4">
              <div className="mb-3 flex items-baseline justify-between">
                <h2 className="text-[15px] font-semibold">
                  {monday === thisWeek ? "This week" : `Week of ${formatLocalDate(monday, "d MMM")}`}
                </h2>
                <p className="tabular text-sm text-ink-3">
                  {formatLocalDate(monday, "d MMM")}–{formatLocalDate(addDays(monday, 6), "d MMM")} · {list.length}{" "}
                  {list.length === 1 ? "entry" : "entries"}
                </p>
              </div>
              <ul className="flex flex-col gap-4">
                {list.map((e) => (
                  <li key={e.id} className="grid grid-cols-[3rem_1fr] gap-x-3">
                    <p className="pt-0.5 text-sm text-ink-3">{formatLocalDate(e.entry_date, "EEE")}</p>
                    <div className="flex flex-col gap-1">
                      <p className="leading-snug">{e.moved_forward}</p>
                      {e.learned ? <p className="text-sm text-ink-2">Learned: {e.learned}</p> : null}
                      {e.first_step ? <p className="text-sm text-ink-2">Next: {e.first_step}</p> : null}
                      {e.items ? (
                        <p className="text-xs text-ink-3">
                          {e.items.tracks ? `${e.items.tracks.name} · ` : ""}
                          {e.items.title}
                        </p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
        {truncated ? <p className="border-t border-rule pt-4 text-sm text-ink-3">Older weeks aren&apos;t shown here.</p> : null}
      </div>
    </>
  );
}
