/**
 * GET /api/export: everything you've written in Shipped, as one JSON file.
 *
 * Your own copy of your data (the database stays the source; this is the backup
 * you hold). It reads as you, through RLS, so it can only ever contain your
 * rows. Push-device keys are left out: they're useless elsewhere.
 */
import { findViewer } from "@/lib/viewer";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TABLES = [
  "settings",
  "tracks",
  "items",
  "steps",
  "plans",
  "log_entries",
  "reviews",
  "stuck_events",
  "blocks",
  "captures",
  "proposals",
  "ai_drafts",
  "partner_emails",
] as const;

export async function GET(): Promise<Response> {
  const viewer = await findViewer();
  if (!viewer) return Response.json({ error: "Log in first." }, { status: 401 });

  const out: Record<string, unknown> = {
    exported_at: viewer.now.toISOString(),
    timezone: viewer.tz,
    note: "Your Shipped data. Times are UTC (ISO 8601); dates are your local calendar dates.",
  };
  // The API returns at most 1000 rows per request, so read each table page by page.
  const PAGE = 1000;
  for (const table of TABLES) {
    const rows: unknown[] = [];
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await viewer.supabase
        .from(table)
        .select("*")
        .order(table === "settings" || table === "partner_emails" ? "user_id" : "id")
        .range(from, from + PAGE - 1);
      if (error) return Response.json({ error: `Couldn't read ${table}. Try again.` }, { status: 500 });
      rows.push(...(data ?? []));
      if (!data || data.length < PAGE) break;
    }
    out[table] = rows;
  }
  return new Response(JSON.stringify(out, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="shipped-export-${viewer.today}.json"`,
      "Cache-Control": "no-store",
    },
  });
}
