/**
 * The models Shipped uses, one constant per role (v2 §2.2, docs/VERIFY.md).
 *
 * IDs were checked against the providers' model lists on 26 Sep 2026. If a
 * provider rejects an ID, the call fails loudly with the list's URL below: we
 * never fall back to a different model silently.
 */
export type ClaudeModel = {
  id: string;
  label: string;
  /** US dollars per million tokens. */
  inputPerMTok: number;
  outputPerMTok: number;
  /** Sonnet 5 rejects temperature/top_p (400); Haiku 4.5 accepts them. */
  acceptsTemperature: boolean;
  /** output_config.effort: Sonnet 5 supports it; Haiku 4.5 returns an error. */
  acceptsEffort: boolean;
};

/** Small and fast: capture parsing, stuck coach, break-it-down, plan check, notifications. */
export const FAST: ClaudeModel = {
  id: "claude-haiku-4-5",
  label: "Claude Haiku 4.5",
  inputPerMTok: 1,
  outputPerMTok: 5,
  acceptsTemperature: true,
  acceptsEffort: false,
};

/** Stronger: how-to-proceed and the weekly review copilot. */
export const SMART: ClaudeModel = {
  id: "claude-sonnet-5",
  label: "Claude Sonnet 5",
  inputPerMTok: 2,
  outputPerMTok: 10,
  acceptsTemperature: false,
  acceptsEffort: true,
};

/** OpenAI's current recommended file-transcription model. Billed per minute of audio. */
export const STT = {
  id: "gpt-transcribe",
  label: "OpenAI gpt-transcribe",
  usdPerMinute: 0.0045,
};

export const MODEL_LIST_URLS = {
  anthropic: "https://docs.claude.com/en/docs/about-claude/models/overview",
  openai: "https://platform.openai.com/docs/models",
} as const;

/** Cost of one Claude call. Cache writes cost 1.25x input, cache reads 0.1x. */
export function claudeUsd(
  model: ClaudeModel,
  usage: { input_tokens: number; output_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null },
): number {
  const input =
    usage.input_tokens + 1.25 * (usage.cache_creation_input_tokens ?? 0) + 0.1 * (usage.cache_read_input_tokens ?? 0);
  return (input * model.inputPerMTok + usage.output_tokens * model.outputPerMTok) / 1_000_000;
}

export function sttUsd(seconds: number): number {
  return (Math.max(0, seconds) / 60) * STT.usdPerMinute;
}
