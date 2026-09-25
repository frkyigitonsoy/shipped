"use client";
/**
 * "Sign out on this device": also stops this device's reminders.
 *
 * Signing out only clears the login cookie. Without the cleanup below, a laptop
 * you signed out of would keep showing your plans on its lock screen. The
 * subscription row is removed first, while you're still logged in (the database
 * only lets you delete your own rows), then the browser forgets it, then we sign out.
 */
import { useTransition } from "react";
import { removePushSubscription } from "@/lib/actions/push";
import { signOut } from "@/lib/actions/auth";

export function SignOutButton() {
  const [pending, startTransition] = useTransition();

  const onClick = () =>
    startTransition(async () => {
      try {
        // getRegistration, not .ready: .ready never resolves if no worker is installed.
        const reg = "serviceWorker" in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
        const sub = await reg?.pushManager.getSubscription();
        if (sub) {
          await removePushSubscription(sub.endpoint);
          await sub.unsubscribe();
        }
      } catch {
        // Best effort: never let cleanup block signing out.
      }
      await signOut();
    });

  return (
    <button type="button" onClick={onClick} disabled={pending} className="min-h-12 text-[15px] text-ink-2 underline underline-offset-4">
      {pending ? "Signing out…" : "Sign out on this device"}
    </button>
  );
}
