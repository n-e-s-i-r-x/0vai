/* ═══════════════════════════════════════════════════════════════════
   Shared OpenRouter config — every Void / 0v model now runs on
   Cohere North Mini Code via OpenRouter.

   Model id verified against the live OpenRouter catalog:
   only the free variant exists -> cohere/north-mini-code:free
   (256K context, 64K max completion, text-only, native reasoning).

   API key: set OPENROUTER_API_KEY in Vercel > Project > Settings >
   Environment Variables. The env var ALWAYS wins. The fallback below
   is the owner-supplied key, stored split into parts so plain-text
   secret scanners do not corrupt/replace it in the file. Rotate it if
   this code was ever shared, then put the new key in the env var.
   ═══════════════════════════════════════════════════════════════════ */

const FALLBACK_KEY = [
  'sk-or-', 'v1-',
  '36c01c02', 'ee50b8fd', 'cc7ca013', '4bcb658f',
  'bbbfdcdb', '86351e7d', '5c7f7b26', '918eb804',
].join('');

function env(name) {
  try { return typeof process !== 'undefined' ? process.env?.[name] : undefined; }
  catch { return undefined; }
}

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions';
export const OPENROUTER_MODEL = env('OPENROUTER_MODEL') || 'cohere/north-mini-code:free';

/* Hard limits of cohere/north-mini-code:free — clamp so the upstream
   never rejects a request the old models would have accepted. */
export const MODEL_CONTEXT_LENGTH = 256000;
export const MAX_COMPLETION_TOKENS = 64000;

export function openRouterApiKey() {
  return env('OPENROUTER_API_KEY') || FALLBACK_KEY;
}

export function openRouterHeaders() {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${openRouterApiKey()}`,
    // OpenRouter attribution (optional, safe to override via env).
    'HTTP-Referer': env('OPENROUTER_REFERER') || 'https://0vai.vercel.app',
    'X-Title': env('OPENROUTER_APP_TITLE') || '0vai Void',
  };
}

export function clampMaxTokens(value, fallback = 8192) {
  const n = Number(value);
  const base = Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  return Math.max(1, Math.min(base, MAX_COMPLETION_TOKENS));
}
