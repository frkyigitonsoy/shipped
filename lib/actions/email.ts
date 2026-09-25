"use server";
/**
 * Settings -> "Send a preview" / "Send a test to my partner" (spec §9.7).
 *
 * Builds exactly the email the scheduler will send on review day, for the
 * current week, marked [Test], and sends it now. It runs as you: your data
 * through RLS, no service role (spec rule 8), and no partner_emails row, so it
 * doesn't count as this week's real email.
 */
import { sendEmail } from "@/lib/email";
import { composePartnerEmail } from "@/lib/partner-email";
import { reviewWeekOf } from "@/lib/time";
import { findViewer } from "@/lib/viewer";
import { fail, ok, type ActionResult } from "./result";

export async function sendPartnerEmailTest(to: "me" | "partner"): Promise<ActionResult<{ sentTo: string }>> {
  const viewer = await findViewer();
  if (!viewer) return fail("You've been logged out. Log in again and retry.");

  let address: string | null | undefined;
  if (to === "partner") {
    address = viewer.settings.partner_email;
    if (!address) return fail("Add your partner's email above (and save) first.");
  } else {
    const { data } = await viewer.supabase.auth.getClaims();
    address = data?.claims.email;
    if (!address) return fail("Couldn't find your own email address. Try logging in again.");
  }

  const email = await composePartnerEmail(
    viewer.supabase,
    { user_id: viewer.userId, timezone: viewer.tz, display_name: viewer.settings.display_name },
    reviewWeekOf(viewer.today),
  );
  const result = await sendEmail(address, `[Test] ${email.subject}`, email.text);
  if (!result.ok) return fail(result.message);
  return ok({ sentTo: address });
}
