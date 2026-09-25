"use client";
/**
 * Settings -> Notifications (spec §7.4, ADR 0011).
 *
 * iOS rules that shape this component:
 *   - Push only exists inside the Home Screen app (not in a Safari tab), so we
 *     detect "standalone" mode and show install steps otherwise.
 *   - The permission prompt must come *directly* from a tap: requestPermission()
 *     is the very first thing the click handler awaits. Any await before it (even
 *     a fetch) and iOS silently answers "denied".
 */
import { useEffect, useState, useTransition } from "react";
import { removePushSubscription, savePushSubscription, sendTestNotification } from "@/lib/actions/push";
import { callAction } from "@/components/callAction";
import { Button, FormError } from "@/components/ui";

type State = "loading" | "unsupported" | "install" | "denied" | "off" | "on";

/** Web Push wants the public key as raw bytes, not the base64url text we store. */
function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes; // (no return type annotation: TS 5.9 needs Uint8Array<ArrayBuffer> inferred here)
}

/** Does an existing subscription use this public key? (Compare the raw bytes.) */
function sameKey(existing: ArrayBuffer | null, wanted: Uint8Array): boolean {
  if (!existing) return false;
  const a = new Uint8Array(existing);
  return a.length === wanted.length && a.every((byte, i) => byte === wanted[i]);
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.matchMedia("(display-mode: fullscreen)").matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIOS(): boolean {
  return /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

export function Notifications({ vapidPublicKey }: { vapidPublicKey: string | null }) {
  const [state, setState] = useState<State>("loading");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
    if (!supported) {
      // iOS Safari tabs have no push at all: the fix is installing, not a new browser.
      setState(isIOS() && !isStandalone() ? "install" : "unsupported");
      return;
    }
    if (Notification.permission === "denied") return setState("denied");
    // "On" only once the server confirms it has this device's subscription.
    // The browser can hold a subscription the server never stored (a save that
    // failed, a logout in between); re-saving is harmless (same endpoint = same row).
    navigator.serviceWorker.ready
      .then((reg) => reg.pushManager.getSubscription())
      .then(async (sub) => {
        if (!sub || Notification.permission !== "granted") return setState("off");
        const saved = await callAction(() => savePushSubscription(sub.toJSON()));
        if (saved.ok) setState("on");
        else {
          setState("off");
          setError(saved.message);
        }
      })
      .catch(() => setState("off"));
  }, []);

  async function enable() {
    setError(null);
    setMessage(null);
    if (!vapidPublicKey) return setError("Push isn't configured on the server yet (NEXT_PUBLIC_VAPID_PUBLIC_KEY).");
    try {
      // FIRST await: the permission prompt, straight from the tap (iOS requirement).
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState(permission === "denied" ? "denied" : "off");
        return;
      }
      const reg = await navigator.serviceWorker.ready;
      const key = urlBase64ToUint8Array(vapidPublicKey);
      let sub = await reg.pushManager.getSubscription();
      // A subscription made with an old key (after the keys were rotated) can
      // never receive our pushes: replace it.
      if (sub && !sameKey(sub.options.applicationServerKey, key)) {
        await sub.unsubscribe();
        sub = null;
      }
      sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
      const result = await callAction(() => savePushSubscription(sub.toJSON()));
      if (!result.ok) return setError(result.message);
      setState("on");
      setMessage("Notifications are on for this device.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't turn notifications on.");
    }
  }

  async function disable() {
    setError(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (sub) {
        const removed = await callAction(() => removePushSubscription(sub.endpoint));
        if (!removed.ok) return setError(removed.message);
        await sub.unsubscribe();
      }
      setState("off");
      setMessage("Notifications are off for this device.");
    } catch {
      setError("Couldn't turn notifications off. Check your connection and try again.");
    }
  }

  function test() {
    setError(null);
    setMessage(null);
    startTransition(async () => {
      const result = await callAction(() => sendTestNotification());
      if (result.ok) setMessage(`Sent to ${result.data.delivered} of ${result.data.devices} device(s). It should arrive in a few seconds.`);
      else setError(result.message);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {state === "loading" ? <p className="text-ink-3">Checking this device…</p> : null}

      {state === "install" ? <InstallSteps /> : null}

      {state === "unsupported" ? (
        <p className="text-ink-2">This browser can&apos;t receive push notifications. On iPhone, add Shipped to the Home Screen and open it from there.</p>
      ) : null}

      {state === "denied" ? (
        <p className="text-ink-2">
          Notifications are blocked for Shipped. On iPhone: Settings → Notifications → Shipped → Allow Notifications. Then come back here.
        </p>
      ) : null}

      {state === "off" ? (
        <Button onClick={enable} className="w-full">
          Enable notifications
        </Button>
      ) : null}

      {state === "on" ? (
        <div className="flex flex-col gap-2">
          <p className="text-ink-2">Notifications are on for this device.</p>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" onClick={test} disabled={pending}>
              {pending ? "Sending…" : "Send test"}
            </Button>
            <Button variant="quiet" onClick={disable}>
              Turn off here
            </Button>
          </div>
          {/* If pushes stop arriving (e.g. after the keys were changed), this re-subscribes. */}
          <Button variant="quiet" onClick={enable} className="justify-start px-0 text-sm">
            Reconnect this device
          </Button>
        </div>
      ) : null}

      {state !== "on" && state !== "loading" ? (
        <Button variant="quiet" onClick={test} disabled={pending} className="justify-start px-0 text-sm">
          {pending ? "Sending…" : "Send test notification to my other devices"}
        </Button>
      ) : null}

      {message ? <p role="status" className="text-sm text-calm">{message}</p> : null}
      <FormError message={error} />
    </div>
  );
}

function InstallSteps() {
  return (
    <div className="rounded-lg border border-rule px-4 py-3">
      <p className="mb-2 font-medium">Add Shipped to your Home Screen first</p>
      <ol className="list-decimal space-y-1 pl-5 text-[15px] text-ink-2">
        <li>In Safari, tap Share (on iOS 26: tap ••• first).</li>
        <li>Choose Add to Home Screen, keep Open as Web App on, tap Add.</li>
        <li>Open Shipped from the Home Screen and log in there with the email code.</li>
        <li>Come back to Settings and tap Enable notifications.</li>
      </ol>
      <p className="mt-2 text-sm text-ink-3">iPhones only deliver web notifications to apps opened from the Home Screen.</p>
    </div>
  );
}
