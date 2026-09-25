/**
 * Sending Web Push notifications (ADR 0011).
 *
 * `web-push` does the hard parts: it encrypts the payload for each device (only
 * that device can read it) and signs the request with our VAPID private key (so
 * the push service knows it's really us). We POST to each subscription's
 * endpoint, and Apple/Google/Mozilla deliver it to the phone, where public/sw.js
 * shows it.
 *
 * This module never touches the database. Callers pass in subscriptions and
 * decide what to do with the results (delete dead subscriptions, record errors).
 */
import "server-only";
import webpush from "web-push";
import { requireEnv } from "./env";

export type PushPayload = {
  title: string;
  body: string;
  url: string;
  /** Used as the notification "tag": the same tag replaces instead of stacking. */
  tag?: string;
};

export type PushTarget = { id: string; endpoint: string; p256dh: string; auth: string };

export type PushOutcome =
  | { subscriptionId: string; ok: true }
  /** gone = the push service says this subscription no longer exists (404/410): delete it. */
  | { subscriptionId: string; ok: false; gone: boolean; message: string };

let configured = false;

/**
 * Check the VAPID keys and remember them. Throws (with a plain message) if a key
 * is missing or malformed, e.g. the public and private keys swapped. The
 * scheduler calls this *before* claiming anything, so a bad key never turns
 * claimed reminders into lost ones.
 */
export function ensurePushConfigured(): void {
  configure();
}

function configure() {
  if (configured) return;
  const env = requireEnv(["NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"], "Push notifications");
  webpush.setVapidDetails(env.VAPID_SUBJECT, env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  configured = true;
}

/**
 * Send one payload to each of a user's devices. Never throws for delivery
 * problems: each device gets an outcome. (It does throw if the VAPID keys are
 * missing, because that's a setup problem, not a delivery problem.)
 */
export async function sendPush(targets: PushTarget[], payload: PushPayload): Promise<PushOutcome[]> {
  configure();
  const body = JSON.stringify(payload);

  return Promise.all(
    targets.map(async (t): Promise<PushOutcome> => {
      try {
        await webpush.sendNotification({ endpoint: t.endpoint, keys: { p256dh: t.p256dh, auth: t.auth } }, body, {
          // If the phone is offline, keep trying for up to 1 hour, then drop it.
          // A reminder that arrives much later than that is noise (same reason as the 2h stale rule).
          TTL: 60 * 60,
          urgency: "high",
          // Give up on a push service that doesn't answer within 10 s, so one
          // slow device can't eat the tick's 60-second budget.
          timeout: 10_000,
        });
        return { subscriptionId: t.id, ok: true };
      } catch (err) {
        // Push services answer "this subscription no longer exists" with 404 or 410.
        // Network errors and timeouts are plain Errors, not WebPushErrors.
        const isPushError = err instanceof webpush.WebPushError;
        const statusCode = isPushError ? err.statusCode : undefined;
        const gone = statusCode === 404 || statusCode === 410;
        const message = isPushError
          ? `${err.statusCode} ${err.body || err.message}`.slice(0, 500)
          : err instanceof Error
            ? err.message
            : String(err);
        return { subscriptionId: t.id, ok: false, gone, message };
      }
    }),
  );
}
