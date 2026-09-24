// Shipped service worker (ADR 0011).
//
// A service worker is a script the browser keeps registered for this site and
// can wake up even when the app is closed. Ours has one job: receive a push
// message from our server and show it as a notification, then open the right
// screen when you tap it. It deliberately does no caching: the app always
// loads fresh from the server, so there's no stale-app-version class of bug.
//
// This file is plain JavaScript served as-is from /sw.js (not bundled), and it
// must stay at the site root so its "scope" covers every page.
//
// iOS rule that shapes this file: every push MUST end in a shown notification,
// and no promise passed to waitUntil may reject. WebKit counts a push that
// breaks either rule as "silent", and after 3 silent pushes it deletes all of
// the site's push subscriptions. Hence the .catch() calls below.

self.addEventListener("install", () => {
  // Activate a new version immediately instead of waiting for every tab to close.
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  // Take control of already-open pages, so notificationclick can navigate them.
  event.waitUntil(self.clients.claim());
});

self.addEventListener("push", (event) => {
  // Payload sent by lib/push.ts: { title, body, url, tag }.
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch {
    data = { body: event.data ? event.data.text() : "" };
  }

  event.waitUntil(
    self.registration
      .showNotification(data.title || "Shipped", {
        body: data.body || "",
        icon: "/icons/icon-192.png", // used by desktop/Android; iOS always shows the app icon
        // The dedupe key as the notification tag: on browsers that honour it, a
        // repeat replaces instead of stacking. iOS ignores tags, which is why
        // "at most once" is guaranteed by the database, not here (ADR 0008).
        tag: data.tag || undefined,
        data: { url: data.url || "/" },
      })
      .catch(() => undefined),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;

  // iOS treats the tap as a user gesture for only ~2 seconds, and focus() /
  // openWindow() only work inside that window. So: no network calls before them.
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows.find((w) => new URL(w.url).origin === self.location.origin);
      if (open) {
        // The app is already open: bring it forward and go to the target screen.
        const focused = await open.focus();
        if (focused.url !== target) {
          try {
            await focused.navigate(target);
          } catch {
            // navigate() fails for a page this worker doesn't control yet;
            // components/ServiceWorker.tsx listens for this message instead.
            focused.postMessage({ type: "navigate", url: target });
          }
        }
        return;
      }
      // Otherwise open the app at the target screen.
      await self.clients.openWindow(target);
    })().catch(() => undefined),
  );
});
