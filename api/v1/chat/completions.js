export const config = { runtime: 'edge' };

import { UPSTREAM_URL, UPSTREAM_MODEL, upstreamHeaders, clampMaxTokens } from '../../_upstream.js';

const MODEL = UPSTREAM_MODEL; // Poolside Laguna XS 2.1 via NVIDIA NIM
const PUBLIC_MODEL = 'Void V1 Flash';
// Void V1 Flash identity prompt: unchanged, exactly as before.
const IDENTITY = 'You are Void V1 Flash, created by 0vai and powered by Void.';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, api-key, x-api-key',
};

const json = (value, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { ...CORS, 'Content-Type': 'application/json' },
});
const error = (message, code, status = 400) => json({ error: { message, type: status >= 500 ? 'server_error' : 'invalid_request_error', code } }, status);
const now = () => Math.floor(Date.now() / 1000);
const completionId = id => typeof id === 'string' && id ? id.replace(/[^a-zA-Z0-9_.-]/g, '') : `chatcmpl-${Date.now()}`;

/* ─── Show thinkings ────────────────────────────────────────────────
   Thought used to be stripped and thrown away here. Now <think> spans
   inside `content` are MOVED into reasoning / reasoning_content, and
   native provider reasoning is passed through, so API clients can
   display the thinking instead of losing it. */
function extractThoughts(text) {
  let thought = '';
  const clean = String(text || '')
    .replace(/<think(?:ing)?(?:\s[^>]*)?>([\s\S]*?)<\/think(?:ing)?>/gi, (_, inner) => { thought += inner; return ''; })
    .replace(/<\|\|DSML\|\|>([\s\S]*?)<\/\|\|DSML\|\|>/gi, (_, inner) => { thought += inner; return ''; })
    .replace(/<think(?:ing)?\s*\/?>/gi, '')
    .trim();
  return { thought: thought.trim(), content: clean };
}

/* Streaming version: same idea, chunk by chunk. Returns both streams
   separately instead of deleting the thought. */
class ThoughtExtractor {
  constructor() { this.pending = ''; this.inside = false; }
  push(value) {
    this.pending += value;
    let contentOut = '', thoughtOut = '';
    while (this.pending) {
      if (this.inside) {
        const end = this.pending.search(/<\/think(?:ing)?>/i);
        if (end < 0) {
          // Emit all but a tail that might be a split closing tag.
          const safe = Math.max(0, this.pending.length - 12);
          thoughtOut += this.pending.slice(0, safe);
          this.pending = this.pending.slice(safe);
          break;
        }
        thoughtOut += this.pending.slice(0, end);
        const close = this.pending.match(/<\/think(?:ing)?>/i)[0];
        this.pending = this.pending.slice(end + close.length);
        this.inside = false;
      } else {
        const match = this.pending.match(/<think(?:ing)?(?:\s[^>]*)?>/i);
        if (!match) {
          const safe = Math.max(0, this.pending.length - 12);
          contentOut += this.pending.slice(0, safe);
          this.pending = this.pending.slice(safe);
          break;
        }
        contentOut += this.pending.slice(0, match.index);
        this.pending = this.pending.slice(match.index + match[0].length);
        this.inside = true;
      }
    }
    return { content: contentOut, thought: thoughtOut };
  }
  finish() {
    const rest = this.pending;
    const result = this.inside ? { content: '', thought: rest } : { content: rest, thought: '' };
    this.pending = ''; this.inside = false;
    return result;
  }
}

function sse(payload) { return `data: ${JSON.stringify(payload)}\n\n`; }
function chunk(id, created, delta, finish_reason = null) {
  return { id, object: 'chat.completion.chunk', created, model: PUBLIC_MODEL, choices: [{ index: 0, delta, finish_reason }] };
}
const thinkDelta = text => ({ reasoning_content: text, reasoning: text });

function reasoningOf(delta) {
  if (typeof delta?.reasoning_content === 'string' && delta.reasoning_content) return delta.reasoning_content;
  if (typeof delta?.reasoning === 'string' && delta.reasoning) return delta.reasoning;
  if (Array.isArray(delta?.reasoning_details)) {
    const text = delta.reasoning_details.map(d => (typeof d?.text === 'string' ? d.text : '')).join('');
    if (text) return text;
  }
  return '';
}

/* Reasoning is ON by default so clients see thinking. Opt out with
   reasoning_effort:"none", think:false, include_reasoning:false, or
   reasoning:{enabled:false} / reasoning:{effort:"none"}. */
function resolveReasoning(input) {
  if (input.include_reasoning === false) return null;
  const norm = v => ({ default: 'medium', rapid: 'low', low: 'low', medium: 'medium', high: 'high', extrahigh: 'high', max: 'high' }[String(v).toLowerCase()]);
  const r = input.reasoning;
  if (r && typeof r === 'object') {
    if (r.enabled === false) return null;
    if (r.effort !== undefined) {
      const rawEffort = String(r.effort).toLowerCase();
      if (rawEffort === 'none' || rawEffort === 'off') return null;
      return { effort: norm(rawEffort) || 'medium' };
    }
    if (Number.isFinite(Number(r.max_tokens)) && Number(r.max_tokens) > 0)
      return { max_tokens: Math.floor(Number(r.max_tokens)) };
  }
  if (input.reasoning_effort !== undefined) {
    const raw = String(input.reasoning_effort).toLowerCase();
    if (raw === 'none' || raw === 'off') return null;
    const e = norm(raw);
    if (e) return { effort: e };
  }
  if (input.think === false) return null;
  return { effort: 'medium' };
}

/* Laguna XS 2.1 is text-only on this endpoint: flatten content part arrays instead of
   letting an image part fail the whole request upstream. */
function toUpstreamMessages(messages) {
  return messages.map(m => {
    if (!m || typeof m.content === 'string' || m.content == null) return m;
    if (!Array.isArray(m.content)) return { ...m, content: String(m.content) };
    const parts = [];
    for (const part of m.content) {
      if (typeof part === 'string') parts.push(part);
      else if ((part?.type === 'text' || part?.type === 'input_text') && typeof part.text === 'string') parts.push(part.text);
      else if (part?.type === 'image_url' || part?.type === 'input_image' || part?.type === 'image')
        parts.push('[An image was attached, but this model is text-only and cannot view images.]');
      else if (typeof part?.text === 'string') parts.push(part.text);
    }
    return { ...m, content: parts.join('\n') };
  });
}

export default async function handler(request) {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
  if (request.method !== 'POST') return error('Only POST is supported.', 'method_not_allowed', 405);

  let input;
  try { input = await request.json(); } catch { return error('Request body must be valid JSON.', 'invalid_json'); }
  if (!Array.isArray(input.messages) || input.messages.length === 0) return error('messages must be a non-empty array.', 'invalid_messages');

  const stream = input.stream === true;
  const reasoning = resolveReasoning(input);
  const upstreamBody = {
    model: MODEL,
    messages: toUpstreamMessages([{ role: 'system', content: IDENTITY }, ...input.messages]),
    stream,
    temperature: typeof input.temperature === 'number' ? input.temperature : 0.7,
    max_tokens: clampMaxTokens(input.max_tokens ?? input.max_completion_tokens, 8192),
  };
  for (const key of ['tools', 'tool_choice', 'response_format', 'stop', 'top_p', 'top_k', 'seed', 'frequency_penalty', 'presence_penalty']) {
    if (input[key] !== undefined) upstreamBody[key] = input[key];
  }
  if (reasoning) { upstreamBody.reasoning = reasoning; upstreamBody.include_reasoning = true; upstreamBody.chat_template_kwargs = { enable_thinking: true }; }
  else { upstreamBody.reasoning = { effort: 'none' }; upstreamBody.chat_template_kwargs = { enable_thinking: false }; }

  let upstream;
  try {
    upstream = await fetch(UPSTREAM_URL, { method: 'POST', headers: upstreamHeaders(), body: JSON.stringify(upstreamBody), signal: request.signal });
  } catch (e) {
    if (request.signal?.aborted) return error('Request cancelled.', 'cancelled', 499);
    return error('The model is temporarily unavailable.', 'upstream_unavailable', 503);
  }
  if (!upstream.ok) {
    try { await upstream.body?.cancel(); } catch {}
    if (upstream.status === 429) return error('Rate limit reached for this model. Please wait and try again.', 'rate_limited', 429);
    return error('The model is temporarily unavailable.', 'upstream_error', upstream.status >= 500 ? 503 : upstream.status);
  }

  if (!stream) {
    let data; try { data = await upstream.json(); } catch { return error('The model returned invalid JSON.', 'invalid_upstream_response', 502); }
    const choice = data?.choices?.[0] || {};
    const message = choice.message || {};
    const { thought: taggedThought, content: cleanContent } = extractThoughts(message.content);
    const thought = reasoningOf(message) || taggedThought;
    const output = { role: 'assistant', content: cleanContent };
    if (thought) { output.reasoning_content = thought; output.reasoning = thought; }
    if (message.reasoning_details !== undefined) output.reasoning_details = message.reasoning_details;
    for (const key of ['tool_calls', 'function_call', 'audio']) if (message[key] !== undefined) output[key] = message[key];
    return json({ id: completionId(data.id), object: 'chat.completion', created: data.created || now(), model: PUBLIC_MODEL,
      choices: [{ index: 0, message: output, finish_reason: choice.finish_reason || 'stop' }],
      usage: data.usage || { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } });
  }

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      const write = value => { try { controller.enqueue(encoder.encode(value)); } catch {} };
      const id = `chatcmpl-${Date.now()}`; const created = now(); const extractor = new ThoughtExtractor();
      let buffer = ''; const decoder = new TextDecoder();
      const handle = raw => {
        if (raw === '[DONE]') return;
        let data; try { data = JSON.parse(raw); } catch { return; }
        const choice = data?.choices?.[0]; if (!choice) return;
        const delta = choice.delta || {};
        // Native reasoning first, shown as thinking.
        const nativeThought = reasoningOf(delta);
        if (nativeThought) write(sse(chunk(id, created, thinkDelta(nativeThought))));
        // reasoning_details duplicates the same text, so it is only kept
        // on non-streaming responses, not re-emitted as its own chunk.
        // Tagged <think> inside content is moved into thinking, not deleted.
        if (typeof delta.content === 'string') {
          const { content: text, thought } = extractor.push(delta.content);
          if (thought) write(sse(chunk(id, created, thinkDelta(thought))));
          if (text) write(sse(chunk(id, created, { content: text })));
        }
        for (const key of ['tool_calls', 'function_call']) if (delta[key] !== undefined) write(sse(chunk(id, created, { [key]: delta[key] })));
        if (choice.finish_reason) write(sse(chunk(id, created, {}, choice.finish_reason)));
      };
      try {
        const reader = upstream.body?.getReader();
        while (reader) {
          const { done, value } = await reader.read(); if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\n/); buffer = lines.pop() || '';
          for (const line of lines) { const value = line.trim(); if (value.startsWith('data:')) handle(value.slice(5).trim()); }
        }
        if (buffer.trim().startsWith('data:')) handle(buffer.trim().slice(5).trim());
        const tail = extractor.finish();
        if (tail.thought) write(sse(chunk(id, created, thinkDelta(tail.thought))));
        if (tail.content) write(sse(chunk(id, created, { content: tail.content })));
      } catch { if (!request.signal?.aborted) write(sse(chunk(id, created, { content: '\n[Stream interrupted.]' }))); }
      write('data: [DONE]\n\n');
      try { controller.close(); } catch {}
    },
  });
  return new Response(readable, { status: 200, headers: { ...CORS, 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no' } });
}
