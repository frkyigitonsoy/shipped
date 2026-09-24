"use client";
/**
 * Registers public/sw.js once the app has loaded, and follows "go to this
 * screen" messages from it (sent when you tap a notification while the app is
 * open but the worker can't navigate the page itself).
 *
 * Renders nothing. It lives in the logged-in layout so every screen has it.
 */
import { useEffect } from "react";
import { useRouter } from "next/navigation";

export function ServiceWorker() {
  const router = useRouter();

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;

    // updateViaCache: "none" = always check the network for a new sw.js,
    // so a fix to the worker reaches phones on the next visit.
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch((err) => {
      console.error("[shipped] service worker registration failed:", err);
    });

    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; url?: string } | null;
      if (data?.type === "navigate" && typeof data.url === "string") {
        const url = new URL(data.url, window.location.origin);
        if (url.origin === window.location.origin) router.push(url.pathname + url.search);
      }
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [router]);

  return null;
}
