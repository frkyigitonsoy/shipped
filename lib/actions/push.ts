"use server";
/**
 * Push subscriptions, saved from the "Enable notifications" button (ADR 0011).
 *
 * The browser creates the subscription (an endpoint URL at Apple/Google plus
 * two encryption keys); we store it so the scheduler knows where to deliver.
 * All of this runs as the logged-in user. The service role isn't needed
 * (spec rule 8), because RLS lets you manage your own subscriptions.
 */
import { dbFailure } from "@/lib/db-errors";
import { EnvError } from "@/lib/env";
import { sendPush } from "@/lib/push";
import { refreshAll } from "@/lib/refresh";
import { firstIssue, pushSubscriptionSchema } from "@/lib/schemas";
import { findViewer } from "@/lib/viewer";
import { fail, ok, unexpected, type ActionResult } from "./result";

const NOT_LOGGED_IN = "You've been logged out. Log in again and retry.";

export async function savePushSubscription(subscription: unknown): Promise<ActionResult<null>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const parsed = pushSubscriptionSchema.safeParse(subscription);
  if (!parsed.success) return fail(firstIssue(parsed.error));
  const { endpoint, keys } = parsed.data;

  // Same device subscribing again = same endpoint: update the keys instead of adding a row.
  const { error } = await viewer.supabase
    .from("push_subscriptions")
    .upsert({ user_id: viewer.userId, endpoint, p256dh: keys.p256dh, auth: keys.auth }, { onConflict: "endpoint" });
  if (error) return dbFailure("savePushSubscription", error);
  refreshAll();
  return ok(null);
}

export async function removePushSubscription(endpoint: string): Promise<ActionResult<null>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);
  const { error } = await viewer.supabase.from("push_subscriptions").delete().eq("endpoint", endpoint);
  if (error) return dbFailure("removePushSubscription", error);
  refreshAll();
  return ok(null);
}

/** Settings -> "Send test notification": one push to each of your devices, right now. */
export async function sendTestNotification(): Promise<ActionResult<{ devices: number; delivered: number }>> {
  const viewer = await findViewer();
  if (!viewer) return fail(NOT_LOGGED_IN);

  const { data: subs, error } = await viewer.supabase.from("push_subscriptions").select("id, endpoint, p256dh, auth");
  if (error) return dbFailure("sendTestNotification", error);
  if (!subs || subs.length === 0) {
    return fail("No device has notifications enabled yet. Open Shipped from your Home Screen and tap Enable notifications.");
  }

  try {
    const outcomes = await sendPush(subs, {
      title: "Shipped",
      body: "Test notification. If you can read this, reminders will reach you.",
      url: "/settings",
      tag: "test",
    });
    // The push service says these devices no longer exist: forget them.
    const gone = outcomes.filter((o) => !o.ok && o.gone).map((o) => o.subscriptionId);
    if (gone.length > 0) await viewer.supabase.from("push_subscriptions").delete().in("id", gone);

    const delivered = outcomes.filter((o) => o.ok).length;
    if (delivered === 0) {
      const first = outcomes.find((o) => !o.ok);
      const reason = first && !first.ok ? first.message : "unknown";
      return fail(
        gone.length > 0
          ? "That device's subscription had expired and was removed. Tap Enable notifications again."
          : `The push service refused the message (${reason}).`,
      );
    }
    refreshAll();
    return ok({ devices: subs.length, delivered });
  } catch (err) {
    if (err instanceof EnvError) return fail(err.message);
    return unexpected("sendTestNotification", err);
  }
}
