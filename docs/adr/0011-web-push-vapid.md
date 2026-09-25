# ADR 0011: Web Push with VAPID

**Status:** Accepted · **Date:** 2026-09-25

## Context

Every reminder in Shipped is a notification on the owner's iPhone, sent from our server at a chosen minute. We need a way for a server to make a phone buzz when the app isn't open.

How **Web Push** works, in three parties:

1. **The browser/device** (Safari on iOS) creates a *push subscription*: a unique URL at Apple's push service (the *endpoint*) plus two keys used to encrypt messages for this device (`p256dh`, `auth`). We store these in `push_subscriptions`.
2. **Our server** encrypts a small payload (title, body, URL) for that device and POSTs it to the endpoint.
3. **The push service** (Apple's, Google's or Mozilla's, depending on the browser) delivers it to the device, which wakes our **service worker** (`public/sw.js`) to display it.

**VAPID** (Voluntary Application Server Identification) is how the push service knows the message really comes from us. We generate a key pair once. The public key goes into the subscription (so only our server can push to it), and the private key signs every request. `VAPID_SUBJECT` is a contact address (`mailto:`) that the push service can use if something goes wrong.

## Options considered

**A. Web Push with VAPID via the `web-push` npm package (chosen).**
- Plus: an open standard. It works on iOS 16.4+ Home Screen apps, Android and desktop, and needs no Apple developer account and no third-party service. `web-push` handles the encryption and signing: one function call per message.
- Minus: on iOS, only after "Add to Home Screen" and a permission prompt triggered by a tap. No delivery receipts. If a device unsubscribes, we only find out when a push fails with HTTP 404/410.

**B. A push provider** (OneSignal, Firebase Cloud Messaging).
- Plus: dashboards, analytics, retries.
- Minus: another account and SDK, and your notification content passes through a third party. On iOS web it still uses Web Push underneath.

**C. Email or SMS reminders instead.**
- Plus: works without installing anything.
- Minus: the wrong channel for "if it's 07:30, then open the draft". SMS costs money, and email is where attention goes to die.

## Decision

Option A.
- `lib/push.ts` wraps `web-push`: it sets the VAPID details once and sends one payload to all of a user's subscriptions.
- `public/sw.js` handles `push` and `notificationclick`:
  - `push` **always** shows a notification and never lets a promise reject. WebKit counts a push that shows nothing (or whose handler rejects) as "silent", and after 3 silent pushes it deletes all of the site's subscriptions.
  - `notificationclick` focuses the open app and navigates, or opens it at the notification's URL. It does no network calls first, because iOS treats the tap as a user gesture for only ~2 seconds.
  - The notification `tag` is set to the dedupe key. Browsers that honour tags replace a repeat instead of stacking it, but **iOS ignores tags**, so "at most once" is the database's job (ADR 0008), not the phone's.
- `/settings` has **Enable notifications**. It calls `Notification.requestPermission()` directly inside the tap handler (iOS requires a user gesture), subscribes with the VAPID public key, and saves the subscription through a server action. **Send test notification** sends one immediately.
- When a push fails with 404 or 410 ("this subscription no longer exists"), that subscription row is deleted. If at least one of the user's devices accepted the push, the notification counts as sent. Only when every device fails is the first failure's message written to the notification's `error` column, with no retry loop (ADR 0008).

## Consequences

- Keys: `NEXT_PUBLIC_VAPID_PUBLIC_KEY` (public, needed by the browser to subscribe), `VAPID_PRIVATE_KEY` (secret, server only), `VAPID_SUBJECT`. **Changing the key pair invalidates every existing subscription**: after rotating, press "Enable notifications" again on each device (RUNBOOK).
- A subscription belongs to one device/browser. Safari and the Home Screen app on the same phone are separate, so enable notifications *from the Home Screen app*.
- Payloads are small JSON (`{title, body, url, tag}`, where `tag` is the dedupe key), well under the ~4 KB limit.

## What would make us revisit this

- Apple's Declarative Web Push (Safari 18.4+, where notifications can be shown without a service worker) becomes the only reliable path on iOS.
- We need guaranteed delivery or delivery receipts.
