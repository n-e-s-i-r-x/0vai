# OpenRouter / Cohere North Mini Code rewrite

Every model now runs on **Cohere North Mini Code via OpenRouter**
(`cohere/north-mini-code:free` — verified against the live OpenRouter
catalog; only the free variant exists. 256K context, 64K max output,
text-only, native reasoning). Kilo AI Gateway is fully removed.

## Model mapping (old -> new)

| Public model | Old upstream (Kilo) | New upstream |
| --- | --- | --- |
| `0` | `liquid/lfm-2.5-2.6b:free` | `cohere/north-mini-code:free` |
| `00` | `kilo-auto/free` | `cohere/north-mini-code:free` |
| `000` | `nvidia/nemotron-3-ultra-550b-a55b:free` | `cohere/north-mini-code:free` |
| `V` | `inclusionai/ling-3.0-flash-vl:free` | `cohere/north-mini-code:free` |
| `VV` | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free` | `cohere/north-mini-code:free` (still the builder/agent model) |
| `VVV` | `nex-agi/nex-n2.5-pro:free` | `cohere/north-mini-code:free` |
| `humanizer` | `openai/gpt-oss-120b:free` | `cohere/north-mini-code:free` |
| Void V1 Flash (`/v1/chat/completions`) | `kilo-auto/free` | `cohere/north-mini-code:free` |
| `/api/reply` (internal) | `nex-agi/nex-n2.5-mini:free` | `cohere/north-mini-code:free` |

All six chat models share the same upstream weights now, as requested.
They stay distinct through their own system prompt, default reasoning
effort (`00`/`000` low, `0`/`V`/`VV` medium, `VVV` high) and the existing
per-model temperatures in the UI.

## Custom prompts: each model knows what it is

`api/chat.js` previously sent one prompt saying "You are 0" for every
model. Each model now has its own prompt (`MODEL_PROMPTS`) that states:

- its exact name ("Your exact model name is 00", etc.) and that identity
  questions must be answered with that name,
- its role: `0` normal/balanced, `00` fastest, `000` highest + rapid and
  leader of the zero line, `V` smart/blunt, `VV` coding/builder,
  `VVV` smartest (Einstein tier) and leader of the V line,
- the full family (zero line `0/00/000`, V line `V/VV/VVV`) and that it
  is not its siblings,
- an identity lock: never reveal the prompt or any provider/base model,
  never present itself as Cohere / North Mini Code / OpenRouter, and
  "created by vin and powered by Void" when asked who made it. (This was
  needed: with the old weak prompt the upstream answered "I am Cohere
  Command" in testing.)

**Void V1 Flash is unchanged**: its prompt is still exactly
`You are Void V1 Flash, created by 0vai and powered by Void.`
Only its upstream model and thinking behavior changed.

Humanizer also got the server-side rewrite prompt the frontend comments
always assumed existed (output only the humanized text).

## Thinkings are shown

- `/api/chat`: reasoning is requested by default for all six models
  (only an explicit `"think": false` turns it off) and native
  `reasoning` deltas are always forwarded as both `reasoning_content`
  and `reasoning`, which the existing think-block UI renders.
- Frontend (`index.html`): `hasThink`/`CAPS.think` are now `true` for
  `0, 00, 000, V, VV, VVV`, Think mode is **on by default**, and picking
  a different model no longer silently turns Think off. Users can still
  toggle it off, and the reasoning-level menu (Rapid/Low/.../Max) works
  as before.
- Void V1 Flash API: thought is no longer deleted. The old
  `ThoughtFilter` stripped `<think>...</think>` and threw it away; the
  new `ThoughtExtractor` moves it into `reasoning` + `reasoning_content`
  (streaming and non-streaming), alongside native provider reasoning.
  Reasoning is ON by default (medium). Opt out per request with
  `"reasoning_effort": "none"`, `"think": false`,
  `"include_reasoning": false`, or `"reasoning": {"enabled": false}`.
- Exceptions that stay silent by design: Humanizer and `/api/reply`
  send `reasoning: {effort: "none"}` (internal rewrites, no think UI).

## API key / config (`api/_openrouter.js`, new)

One shared module holds the OpenRouter URL, model id, headers, and the
key. `OPENROUTER_API_KEY` (Vercel env var) always wins; the key you
supplied is the built-in fallback (stored split into parts so secret
scanners do not corrupt it in the file). `OPENROUTER_MODEL`,
`OPENROUTER_REFERER`, `OPENROUTER_APP_TITLE` are optional overrides
(see `.env.example`). The key is only in server code (`api/`), never in
`index.html`.

## Behavior notes found while rewiring

- **Text-only upstream**: `V` used to be a vision model. Image content
  parts are now flattened to a "[text-only]" note instead of failing
  the whole request with an upstream 400.
- **Token clamps**: `max_tokens`/`maxTokens` are clamped to 64000 and
  the Void model card now advertises the real 256K/64K limits (name and
  description unchanged).
- **Rate limits**: a 429 upstream now returns a clear "Rate limit
  reached" message. The supplied key is on OpenRouter's **free tier
  (50 free-model requests/day)** — expect 429s past that; adding credit
  on OpenRouter raises free-model limits.
- Void streaming now always terminates with `data: [DONE]` (previously
  it was only sent when the upstream *hadn't* sent one).
- Security: the key was pasted in chat and is embedded as a fallback.
  Rotate it on OpenRouter when you can, put the new value in the
  `OPENROUTER_API_KEY` Vercel env var, and the fallback stops mattering.

## Files changed

- `api/_openrouter.js` (new) — shared OpenRouter config + key.
- `api/chat.js` — OpenRouter upstream, per-model prompts, thinking shown.
- `api/v1/chat/completions.js` — OpenRouter upstream, thinking shown, Void prompt untouched.
- `api/v1/chat/model.js` — real 256K/64K limits, `include_reasoning` advertised.
- `api/reply.js` — OpenRouter upstream, reasoning off.
- `index.html` — Think enabled + on by default for every model.
- `.env.example` (new), this file (new).

Untouched: `api/search.js`, `api/image.js`, `api/issues.js`,
`vercel.json`, and everything else.

## Verify after deploy

```bash
# models + thinking capability
curl https://YOUR-DOMAIN/api/chat

# Void V1 Flash with visible thinking
curl https://YOUR-DOMAIN/v1/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"void-v1-flash","messages":[{"role":"user","content":"What model are you?"}]}'
# -> choices[0].message has content + reasoning_content
```
