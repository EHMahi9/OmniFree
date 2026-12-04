import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';

import {
  MODEL_CATALOG,
  resolveModelKey,
  getFallbackChain,
  DEFAULT_COUNCIL_MEMBERS,
} from '../dist-electron/shared/models.js';
import { ApiError, fetchJson, streamSse } from '../dist-electron/main/providers/http-client.js';
import { FastApiManager } from '../dist-electron/main/providers/api-manager.js';
import { CouncilEngine } from '../dist-electron/main/consensus/council-engine.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function completion(content, model = 'test-model') {
  return jsonResponse({
    model,
    choices: [{ message: { content } }],
    usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
  });
}

test('Phase 1 registry: both current OpenCode and previous OmniFree model IDs exist with fallbacks', () => {
  assert.equal(MODEL_CATALOG['gpt-oss-120b'].modelId, 'openai/gpt-oss-120b');
  assert.equal(MODEL_CATALOG['gpt-oss-20b'].modelId, 'openai/gpt-oss-20b');
  assert.equal(MODEL_CATALOG['nemotron-ultra'].modelId, 'nvidia/nemotron-3-ultra-550b-a55b:free');
  assert.equal(MODEL_CATALOG['gemma-31b'].modelId, 'google/gemma-4-31b-it:free');
  assert.equal(MODEL_CATALOG.llama70b.modelId, 'llama-3.3-70b-versatile');
  assert.equal(MODEL_CATALOG.qwencoder.modelId, 'qwen-2.5-coder-32b');
  assert.equal(MODEL_CATALOG.deepseek_r1.modelId, 'deepseek/deepseek-r1:free');

  assert.equal(resolveModelKey('llama70b'), 'llama70b');
  assert.equal(resolveModelKey('llama-3.3-70b-versatile'), 'llama70b');
  assert.equal(resolveModelKey('qwencoder'), 'qwencoder');
  assert.equal(resolveModelKey('deepseek_r1'), 'deepseek_r1');
  assert.equal(resolveModelKey('chatgpt'), 'gpt-oss-120b');
  assert.equal(resolveModelKey('gemini'), 'gpt-oss-20b');
  assert.equal(resolveModelKey('deepseek'), 'nemotron-ultra');
  assert.equal(resolveModelKey('claude'), 'gemma-31b');

  assert.deepEqual(getFallbackChain('llama70b'), ['gpt-oss-120b', 'gpt-oss-20b']);
  assert.deepEqual(getFallbackChain('gpt-oss-120b'), ['gpt-oss-20b', 'nemotron-ultra']);
  assert.deepEqual(DEFAULT_COUNCIL_MEMBERS, ['gpt-oss-120b', 'gpt-oss-20b', 'nemotron-ultra']);
});

test('Phase 1 HTTP: retries 429 and respects Retry-After', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) {
      return jsonResponse({ error: { message: 'rate limited' } }, 429, { 'retry-after': '0' });
    }
    return jsonResponse({ ok: true });
  };

  const result = await fetchJson({ url: 'https://example.test', retries: 2 });
  assert.equal(result.data.ok, true);
  assert.equal(calls, 2);
});

test('Phase 1 HTTP: timeout produces a typed TIMEOUT error', async () => {
  globalThis.fetch = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });

  await assert.rejects(
    fetchJson({ url: 'https://example.test', timeoutMs: 10, retries: 0 }),
    (error) => error instanceof ApiError && error.code === 'TIMEOUT'
  );
});

test('Phase 1 HTTP: external abort becomes a typed ABORTED error', async () => {
  globalThis.fetch = async (_url, init) =>
    new Promise((_resolve, reject) => {
      init.signal.addEventListener('abort', () => {
        const error = new Error('aborted');
        error.name = 'AbortError';
        reject(error);
      });
    });

  const controller = new AbortController();
  setTimeout(() => controller.abort(), 5);

  await assert.rejects(
    fetchJson({ url: 'https://example.test', signal: controller.signal, retries: 0 }),
    (error) => error instanceof ApiError && error.code === 'ABORTED'
  );
});

test('Phase 1 HTTP: does not retry authentication failures', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return jsonResponse({ error: { message: 'invalid key' } }, 401);
  };

  await assert.rejects(
    fetchJson({ url: 'https://example.test', retries: 2 }),
    (error) => error instanceof ApiError && error.code === 'AUTH'
  );
  assert.equal(calls, 1);
});

test('Phase 1 HTTP: parses OpenAI-compatible SSE deltas', async () => {
  const encoder = new TextEncoder();
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Hello"}}]}\n\n'));
          controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":" world"}}]}\n\n'));
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          controller.close();
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } }
    );

  const deltas = [];
  const result = await streamSse({
    url: 'https://example.test',
    method: 'POST',
    body: { stream: true },
    onDelta: (delta, accumulated) => deltas.push([delta, accumulated]),
  });

  assert.equal(result.content, 'Hello world');
  assert.deepEqual(deltas, [
    ['Hello', 'Hello'],
    [' world', 'Hello world'],
  ]);
});

test('Phase 1 routing: unknown model keys fail fast with an actionable error', async () => {
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    return completion('should not be called');
  };

  const api = new FastApiManager('groq-key');
  const result = await api.queryModel({ modelKey: 'not-a-real-model', prompt: 'hello' });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'BAD_REQUEST');
  assert.match(result.error, /Unknown model/);
  assert.equal(called, false);
});

test('Phase 1 routing: missing primary key is not masked by a fallback provider key error', async () => {
  const api = new FastApiManager('', '');
  const result = await api.queryModel({ modelKey: 'gpt-oss-20b', prompt: 'hello' });

  assert.equal(result.ok, false);
  assert.equal(result.code, 'AUTH');
  assert.match(result.error, /Groq API key is not configured/);
  assert.ok(result.warnings.some((warning) => /OpenRouter API key not configured/.test(warning)));
});

test('Phase 1 routing: llama70b falls back to GPT-OSS 120B on 404', async () => {
  const seen = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    seen.push(body.model);
    if (seen.length === 1) return jsonResponse({ error: { message: 'model not found' } }, 404);
    return completion('fallback answer', body.model);
  };

  const api = new FastApiManager('groq-key');
  const result = await api.queryModel({ modelKey: 'llama70b', prompt: 'hello' });

  assert.equal(result.ok, true);
  assert.equal(result.content, 'fallback answer');
  assert.equal(result.usedFallback, true);
  assert.equal(result.modelKey, 'gpt-oss-120b');
  assert.deepEqual(seen, ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b']);
});

test('Phase 1 Council: fan-out and synthesis produce a real final answer', async () => {
  const seen = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const system = body.messages?.[0]?.content || '';
    seen.push(body.model);
    if (system.includes('synthesizer')) {
      assert.equal(body.stream, true);
      const frame = (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
      return new Response(frame('## Final synthesized answer') + frame('\n\nResolved tradeoff.') + 'data: [DONE]\n\n', {
        headers: { 'content-type': 'text/event-stream' },
      });
    }
    if (body.model === 'openai/gpt-oss-120b') return completion('Architecture draft.', body.model);
    if (body.model === 'openai/gpt-oss-20b') return completion('Implementation draft.', body.model);
    return completion('Audit draft.', body.model);
  };

  const api = new FastApiManager('groq-key', 'openrouter-key');
  const engine = new CouncilEngine(api);
  const events = [];
  const turn = await engine.run({
    prompt: 'Design a rate limiter',
    depthMode: 'fast',
    keys: { groqKey: 'groq-key', openrouterKey: 'openrouter-key' },
    onEvent: (event) => events.push(event.phase),
  });

  assert.equal(turn.status, 'completed');
  assert.match(turn.masterAnswer, /Final synthesized answer/);
  assert.equal(turn.quorum, '3/3');
  assert.equal(turn.contributions.length, 3);
  assert.ok(turn.consensusScore > 0);
  assert.ok(events.includes('fanout'));
  assert.ok(events.includes('synthesis'));
  assert.equal(events.filter((phase) => phase === 'delta').length, 2);
  assert.ok(seen.includes('openai/gpt-oss-120b'));
  assert.ok(seen.includes('openai/gpt-oss-20b'));
  assert.ok(seen.includes('nvidia/nemotron-3-ultra-550b-a55b:free'));
});

test('Phase 1 Council: missing member key degrades quorum but still synthesizes', async () => {
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    const system = body.messages?.[0]?.content || '';
    if (system.includes('synthesizer')) return completion('## Final answer from available members');
    return completion(`Draft from ${body.model}`, body.model);
  };

  const api = new FastApiManager('groq-key', '');
  const engine = new CouncilEngine(api);
  const turn = await engine.run({
    prompt: 'Explain consensus',
    depthMode: 'fast',
    keys: { groqKey: 'groq-key', openrouterKey: '' },
  });

  assert.equal(turn.status, 'completed');
  assert.equal(turn.quorum, '2/3 (degraded)');
  assert.equal(turn.contributions.length, 3);
  assert.match(turn.contributions[2].response, /Unavailable/);
});

test('Phase 1 Council: all members failing returns an actionable error', async () => {
  const api = new FastApiManager('', '');
  const engine = new CouncilEngine(api);
  const turn = await engine.run({
    prompt: 'No keys available',
    depthMode: 'fast',
    keys: { groqKey: '', openrouterKey: '' },
  });

  assert.equal(turn.status, 'error');
  assert.match(turn.error, /API key is not configured/i);
  assert.equal(turn.quorum, '0/0');
});
