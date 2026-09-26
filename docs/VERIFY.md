# Verify: models and providers

What Shipped v2 calls, checked against the providers' own model lists. Re-check here before changing `lib/ai/models.ts`.

## Model IDs (checked 26 Sep 2026)

| Role | ID in code | Resolves to | How it was checked |
|---|---|---|---|
| FAST (capture parsing, stuck coach, break it down, plan check, notifications) | `claude-haiku-4-5` | `claude-haiku-4-5-20251001`, Claude Haiku 4.5 | `GET https://api.anthropic.com/v1/models/claude-haiku-4-5` with the project key |
| SMART (how should I proceed, review copilot) | `claude-sonnet-5` | `claude-sonnet-5`, Claude Sonnet 5 | `GET https://api.anthropic.com/v1/models/claude-sonnet-5` |
| STT (speech to text) | `gpt-transcribe` | created 2026-07-27 | `GET https://api.openai.com/v1/models/gpt-transcribe`; OpenAI's speech-to-text guide names it the recommended file-transcription model |

If a provider rejects an ID, the call fails loudly (server log and Settings → AI) with the model list to check: <https://docs.claude.com/en/docs/about-claude/models/overview> or <https://platform.openai.com/docs/models>. The code never falls back to another model.

## Prices used for the cost log (`ai_calls.usd`)

| Model | Price |
|---|---|
| Claude Haiku 4.5 | $1 / $5 per million input / output tokens |
| Claude Sonnet 5 | $2 / $10 per million input / output tokens |
| gpt-transcribe | $0.0045 per minute of audio |

Cache writes count at 1.25x and cache reads at 0.1x the input price. The daily ceiling is `MAX_AI_USD_PER_DAY` (default $1.00).

## Differences from the spec, and why

- **Temperature on SMART calls.** The spec asks for temperature 0 everywhere except the stuck coach (0.4) and notifications (0.3). Claude Sonnet 5 rejects sampling parameters with a 400, so SMART calls send none and use `output_config.effort: "medium"` instead. FAST calls (Haiku 4.5) use the spec's temperatures.
- **Speech-to-text language.** `gpt-transcribe` takes a `languages` list; Shipped sends neither `language` nor `languages`, as the spec asks, so mixed Turkish and English isn't forced into one language.
- **Structured outputs.** Every Claude call uses JSON-schema structured outputs, and the answer is validated again with zod (length limits, word counts, ids, quotes), because the API schema can't express length limits.
