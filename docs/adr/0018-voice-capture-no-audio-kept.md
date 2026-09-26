# ADR 0018: Voice capture, transcribed in memory, never stored

**Status:** Accepted · **Date:** 2026-09-26

## Context

Capture (§6) turns a spoken brain dump into proposals. Speech-to-text needs an external provider; recordings are personal and the spec says audio is never stored (principle 5).

## Options considered

- **Browser speech recognition (Web Speech API).** Free, but unreliable on iOS Home Screen apps and poor with mixed Turkish and English.
- **Upload to Supabase Storage, transcribe later.** Leaves audio at rest; the spec forbids it.
- **POST the recording to our own route, which forwards it to OpenAI in memory (chosen).**

## Decision

- The mic button sits in the middle of the tab bar on every screen (Review left the tab bar; Today links to it and shows it on review day). `/capture` records with `MediaRecorder` (audio/mp4 on iOS, webm elsewhere) at 64 kbit/s, hard stop at 3:00, or takes typed text.
- `POST /api/capture` (Node, 60 s) refuses bodies over 4 MB (Vercel's limit is 4.5 MB), sends the audio to OpenAI `gpt-transcribe` with no language hint, and drops it. Only the transcript is saved (`captures`). STT sits behind an `SttProvider` interface and uses plain `fetch`, so no OpenAI SDK dependency.
- The transcript goes to the FAST model with the context pack; checked proposals are stored and reviewed at `/capture/<id>`.

## Consequences

- No audio file exists anywhere after the request ends. A failed transcription loses the recording; the screen says so and offers typing.
- Vercel's body limit caps a recording at roughly 3 minutes at the chosen bitrate, which matches the UI.

## What would make us revisit this

- Recordings longer than 3 minutes, or a provider with on-device transcription.
