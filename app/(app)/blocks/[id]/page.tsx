/**
 * /blocks/[id]: one focused block (v2 §4.4). Opened right after starting a
 * block, and by its "Block done. Log what moved?" notification.
 */
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { formatInstant } from "@/lib/time";
import { getViewer } from "@/lib/viewer";
import { BlockTimer } from "./BlockTimer";

export const metadata: Metadata = { title: "Block" };

export default async function BlockPage({ params }: PageProps<"/blocks/[id]">) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { supabase, tz } = await getViewer();

  const { data: block } = await supabase
    .from("blocks")
    .select("id, planned_minutes, started_at, ended_at, completed, item_id, items(title), tracks(name)")
    .eq("id", id)
    .maybeSingle();
  if (!block) notFound();

  const logHref = block.item_id ? `/log?item=${block.item_id}` : "/log";
  const what = block.items?.title ?? block.tracks?.name ?? "Focused block";

  return (
    <>
      <Link href="/" className="inline-flex min-h-11 items-center text-sm text-ink-2">
        ‹ Today
      </Link>
      <header className="pb-6 pt-2 text-center">
        <p className="text-sm text-ink-3">
          {block.tracks?.name ? `${block.tracks.name} · ` : ""}
          {block.planned_minutes} minutes from {formatInstant(block.started_at, tz, "HH:mm")}
        </p>
        <h1 className="font-serif text-[26px] leading-snug">{what}</h1>
      </header>

      {block.ended_at ? (
        <div className="flex flex-col gap-4 text-center">
          <p className="text-ink-2">
            {block.completed ? "Block done." : "Stopped early, and saved."} {formatInstant(block.ended_at, tz, "HH:mm")}.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Link href={logHref} className="inline-flex min-h-12 items-center justify-center rounded-lg bg-accent px-5 font-medium text-accent-ink">
              Log it
            </Link>
            <Link href="/" className="inline-flex min-h-12 items-center justify-center rounded-lg border border-rule px-5 font-medium">
              Today
            </Link>
          </div>
        </div>
      ) : (
        <BlockTimer blockId={block.id} startedAt={block.started_at} minutes={block.planned_minutes} logHref={logHref} />
      )}
    </>
  );
}
