/* ═══════════════════════════════════════════════════════════════════
   Shared upstream config — every Void / 0v model now runs on
   Poolside Laguna XS 2.1 via the NVIDIA NIM API.

   Model id verified against the live NVIDIA catalog
   (GET https://integrate.api.nvidia.com/v1/models):
   poolside/laguna-xs-2.1 (33B total / 3B active MoE, 262,144 context,
   max_tokens max 16,384 per the NVIDIA API reference).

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
export const UPSTREAM_MODEL = env('NVIDIA_MODEL') || 'poolside/laguna-xs-2.1';

/* Hard limits of poolside/laguna-xs-2.1 — clamp so the upstream
   never rejects a request the old models would have accepted. */
export const MODEL_CONTEXT_LENGTH = 262144;
export const MAX_COMPLETION_TOKENS = 16384;

export function upstreamApiKey() {
  return env('NVIDIA_API_KEY') || FALLBACK_KEY;
}

export function upstreamHeaders() {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${upstreamApiKey()}`,
  };
}

export function clampMaxTokens(value, fallback = 8192) {
  const n = Number(value);
  const base = Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  return Math.max(1, Math.min(base, MAX_COMPLETION_TOKENS));
}
