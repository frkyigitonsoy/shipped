/**
 * / (Today). M0 version: proves the chain works end to end. You're logged in,
 * your settings row exists (created by the database trigger at signup), and a
 * query through RLS returns your data.
 * M1 fills in the three track slots and the shipped count.
 */
import { signOut } from "@/lib/actions/auth";
import { createClient, getUserId } from "@/lib/supabase/server";
import { formatInstant } from "@/lib/time";
import { PageHeader } from "@/components/ui";

export default async function TodayPage() {
  const supabase = await createClient();
  const userId = await getUserId(supabase);

  // RLS makes this return only *your* settings row, even without a WHERE clause.
  const { data: settings } = await supabase.from("settings").select("timezone").maybeSingle();
  const tz = settings?.timezone ?? "Europe/Istanbul";

  return (
    <>
      <PageHeader title="Today" subtitle={formatInstant(new Date(), tz, "EEEE d MMMM")} />
      <p className="text-ink-2">
        You&apos;re logged in. {settings ? `Time zone: ${tz}.` : "Your settings row is missing; see docs/RUNBOOK.md."}
      </p>
      <p className="mt-2 text-sm text-ink-3">User id: {userId}</p>
      <form action={signOut} className="mt-10">
        <button type="submit" className="min-h-12 text-[15px] text-ink-2 underline underline-offset-4">
          Sign out
        </button>
      </form>
    </>
  );
}
