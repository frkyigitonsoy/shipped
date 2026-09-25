# ADR 0001: A PWA, not a native iOS app

**Status:** Accepted · **Date:** 2026-09-25

## Context

Shipped lives on one iPhone and has to do three things a website normally can't: sit on the Home Screen like an app, send notifications at chosen times, and open in one tap from those notifications. It has one user, no budget line, and it must be understandable by someone learning web development.

A **PWA** (Progressive Web App) is a normal website that also ships a *manifest* (name, icon, "open full screen") and a *service worker* (a small script the browser keeps around to receive pushes). On iOS 16.4 and later, a PWA **added to the Home Screen** can receive Web Push notifications.

## Options considered

**A. Native iOS app (Swift/SwiftUI).**
- Plus: the best notifications on iOS (local notifications with no server at all, rich actions), widgets, polish.
- Minus: an Apple Developer account (99 USD/year) to install it for longer than 7 days; a second language (Swift) and toolchain (Xcode) to learn; a separate backend still needed for the partner email; review and signing friction for every change.

**B. Cross-platform native (React Native / Expo).**
- Plus: one codebase for iOS and Android, native push.
- Minus: still needs the Apple account and build pipeline, adds a large framework on top of React, and the spec's non-goals exclude an App Store app.

**C. PWA (chosen).**
- Plus: one codebase (the website *is* the app), deploys in seconds, no Apple account, no App Store review. The same skills transfer directly to the owner's next project (Assay).
- Minus: push works only after "Add to Home Screen", and only after the user taps a button to allow it (Apple requires a *user gesture*). There are no local notifications: every reminder must come from a server. A login done in Safari doesn't carry into the Home Screen app, because iOS gives each its own cookie storage (see ADR 0004).

## Decision

Build a PWA: `app/manifest.ts` + `public/sw.js` + Web Push (ADR 0011). `/settings` explains how to add it to the Home Screen and has the "Enable notifications" button.

## Consequences

- Every reminder is server-driven, which is why the scheduler exists (ADR 0007) and why sending "exactly once" matters (ADR 0008).
- We depend on Apple's Web Push behaviour. If a push arrives and the service worker doesn't show a notification, iOS can revoke the subscription, so `sw.js` always shows one.
- No Apple account, no store, and a deploy is one command: `npx vercel@latest deploy --prod` (ADR 0013).

## What would make us revisit this

- iOS stops delivering Web Push reliably to Home Screen apps, or restricts it further.
- The app needs something the web can't do on iOS: widgets, reminders with no network, Siri shortcuts, background location.
- Shipped becomes a product for other people who expect to find it in the App Store.
