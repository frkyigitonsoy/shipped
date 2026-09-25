# ADR 0002: Next.js full-stack, not a separate frontend and backend

**Status:** Accepted · **Date:** 2026-09-25

## Context

The app needs pages (Today, Tracks, Log…), code that runs only on a server (checking the login, talking to the database with secrets, sending pushes and emails) and one HTTP endpoint the database scheduler can call. It is built by one person and must stay small enough to read end to end.

**Next.js** is a React framework where one project contains both the pages and the server code. In its *App Router*, a file at `app/(app)/log/page.tsx` becomes the `/log` page (folders in parentheses don't count), and a function marked `'use server'` can be called from a form but runs on the server.

## Options considered

**A. Separate frontend and backend** (e.g. a React single-page app + an Express or FastAPI server).
- Plus: a very explicit boundary; each side can be swapped independently; a classic architecture that's easy to find tutorials for.
- Minus: two projects, two deploys, and an API contract to keep in sync by hand. Login cookies must be shared across two origins (CORS). Double the moving parts for one user.

**B. Next.js full-stack (chosen).**
- Plus: one repository, one deploy, one language (TypeScript) end to end. Server Components read the database directly while rendering, and server actions handle form submissions with no hand-written API. Vercel (made by the Next.js team) hosts it with no configuration. It's also the stack of the owner's next project, Assay.
- Minus: the line between "runs in the browser" and "runs on the server" lives *inside* one codebase, marked by `'use client'` and `'use server'`, and it's easy to blur when learning. Next.js changes quickly (version 15 made `cookies()` and `params` async; version 16 removed the old synchronous fallback and renamed `middleware.ts` to `proxy.ts`), so older tutorials mislead.

**C. A lighter framework** (Remix / React Router 7, SvelteKit, Astro).
- Plus: some are simpler, with fewer conventions.
- Minus: they're not what the owner is learning next, and they bring no clear advantage for this app.

## Decision

Next.js 16 with the App Router, TypeScript, Turbopack (the default bundler) and Tailwind CSS, in a single project deployed to Vercel.

## Consequences

- Reads happen in **Server Components** (the page's code runs on the server and sends finished HTML). Writes happen in **server actions** (ADR 0010).
- Anything secret must stay out of files marked `'use client'` and out of `NEXT_PUBLIC_*` variables. `lib/env.ts` separates the two, and files that must never reach the browser `import 'server-only'`, which makes the build fail if they do.
- Version 16 details (`proxy.ts`, async `cookies()`/`params`) are listed in the spec's §15 and commented where they appear.

## What would make us revisit this

- A second client (a native app, a public API) needs the same backend: then a separate API layer earns its keep.
- Next.js on Vercel's free tier stops fitting (limits, pricing) and hosting elsewhere becomes painful.
