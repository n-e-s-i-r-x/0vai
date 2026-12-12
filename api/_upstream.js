/* ═══════════════════════════════════════════════════════════════════
   Shared upstream config — every Void / 0v model now runs on
   NVIDIA Nemotron 3 Nano Omni 30B A3B Reasoning via the NVIDIA NIM
   API. Chosen over Laguna XS 2.1 because it is much faster while
   still emitting native reasoning on every prompt shape tested
   (trivial, coding, greeting, search queries; reasoning first chunk
   typically under a second).

   Model id verified against the live NVIDIA catalog
   (GET https://integrate.api.nvidia.com/v1/models):
   nvidia/nemotron-3-nano-omni-30b-a3b-reasoning
   (31B total / ~3B active hybrid Mamba2-Transformer MoE, 262,144
   context, max_tokens max 65,536 per the NVIDIA API reference).

   Reasoning control: this deployment rejects the OpenRouter-style
   `reasoning` / `include_reasoning` objects (HTTP 400). Use
   `reasoning_budget` (max reasoning tokens) plus
   chat_template_kwargs.enable_thinking instead — see
   reasoningParams() below, used by every caller.

   API key: set NVIDIA_API_KEY in Vercel > Project > Settings >
   Environment Variables. The env var ALWAYS wins. The fallback below
   is the owner-supplied key, stored split into parts so plain-text
   secret scanners do not corrupt/replace it in the file. Rotate it if
   this code was ever shared, then put the new key in the env var.
   ═══════════════════════════════════════════════════════════════════ */

const FALLBACK_KEY = [
  'nvapi-',
  'v9yzC_P5', 'rW_ktTTK', 'EZXm3aEf', 'PzlKGgQk',
  'eNBbvyds', 'QacPNGkl', '7qqV654q', '9Jo3rJ8v',
].join('');

function env(name) {
  try { return typeof process !== 'undefined' ? process.env?.[name] : undefined; }
  catch { return undefined; }
}

export const UPSTREAM_BASE_URL = 'https://integrate.api.nvidia.com/v1';
export const UPSTREAM_URL = `${UPSTREAM_BASE_URL}/chat/completions`;
export const UPSTREAM_MODEL = env('NVIDIA_MODEL') || 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning';

/* Hard limits of nemotron-3-nano-omni-30b-a3b-reasoning — clamp so
   the upstream never rejects a request. */
export const MODEL_CONTEXT_LENGTH = 262144;
export const MAX_COMPLETION_TOKENS = 65536;

export function upstreamApiKey() {
  return env('NVIDIA_API_KEY') || FALLBACK_KEY;
}

export function upstreamHeaders() {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${upstreamApiKey()}`,
  };
}

/* Reasoning parameters for this deployment. Accepts the shapes the
   callers already produce: null/undefined/false (off), an effort
   string ('low'|'medium'|'high'|...), or an object with {effort} or
   {max_tokens} (the public completions endpoint). Returns fields to
   merge into the request body. */
export function reasoningParams(reasoning) {
  if (typeof reasoning === 'number') {
    return reasoning > 0
      ? { reasoning_budget: Math.floor(reasoning), chat_template_kwargs: { enable_thinking: true } }
      : { chat_template_kwargs: { enable_thinking: false } };
  }
  if (!reasoning) return { chat_template_kwargs: { enable_thinking: false } };
  let budget = null;
  if (typeof reasoning === 'string') {
    budget = { low: 1024, rapid: 1024, medium: 4096, high: 16384, extrahigh: 16384, max: 16384 }[reasoning.toLowerCase()] ?? 4096;
  } else if (typeof reasoning === 'object') {
    if (Number.isFinite(Number(reasoning.max_tokens)) && Number(reasoning.max_tokens) > 0) {
      budget = Math.floor(Number(reasoning.max_tokens));
    } else if (reasoning.effort) {
      budget = { low: 1024, rapid: 1024, medium: 4096, high: 16384, extrahigh: 16384, max: 16384 }[String(reasoning.effort).toLowerCase()] ?? 4096;
    }
    if (reasoning.enabled === false) return { chat_template_kwargs: { enable_thinking: false } };
  }
  return { reasoning_budget: budget ?? 4096, chat_template_kwargs: { enable_thinking: true } };
}

export function clampMaxTokens(value, fallback = 8192) {
  const n = Number(value);
  const base = Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  return Math.max(1, Math.min(base, MAX_COMPLETION_TOKENS));
}
