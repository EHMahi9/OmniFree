import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import esbuild from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { ApiError, streamSse } from '../dist-electron/main/providers/http-client.js';
import { GroqProvider } from '../dist-electron/main/providers/groq-provider.js';
import { OpenRouterProvider } from '../dist-electron/main/providers/openrouter-provider.js';
import { OllamaProvider } from '../dist-electron/main/providers/ollama-provider.js';
import { CustomOpenAiProvider } from '../dist-electron/main/providers/custom-provider.js';
import { FastApiManager } from '../dist-electron/main/providers/api-manager.js';
import { CloudSpendGuard } from '../dist-electron/main/billing/cloud-spend-guard.js';
import { CouncilEngine } from '../dist-electron/main/consensus/council-engine.js';
import { SessionManager } from '../dist-electron/main/sessions/session-manager.js';
import {
  MODEL_CATALOG,
  getModel,
  resolveEffectiveMaxTokens,
  supportsLongOutput,
} from '../dist-electron/shared/models.js';
import {
  buildContinuationPrompt,
  findOpenCodeFenceLang,
  normalizeFenceContinuation,
} from '../dist-electron/shared/markdown.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function sseResponse(frames) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const frame of frames) {
          controller.enqueue(encoder.encode(frame));
        }
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  );
}

test('streamSse preserves finish_reason: "length" and trailing usage frame before [DONE]', async () => {
  globalThis.fetch = async () =>
    sseResponse([
      'data: {"model":"openai/gpt-oss-120b","choices":[{"delta":{"content":"Part 1 "},"finish_reason":null}]}\n\n',
      'data: {"model":"openai/gpt-oss-120b","choices":[{"delta":{"content":"Part 2"},"finish_reason":"length"}]}\n\n',
      'data: {"model":"openai/gpt-oss-120b","choices":[],"usage":{"prompt_tokens":120,"completion_tokens":4096,"total_tokens":4216}}\n\n',
      'data: [DONE]\n\n',
    ]);

  const groq = new GroqProvider('gsk_test');
  const res = await groq.complete({
    model: 'openai/gpt-oss-120b',
    messages: [{ role: 'user', content: 'Write full TestNG suite' }],
    onDelta: () => {},
  });

  assert.equal(res.ok, true);
  assert.equal(res.content, 'Part 1 Part 2');
  assert.equal(res.finishReason, 'length');
  assert.equal(res.completionOutcome, 'output_limit');
  assert.deepEqual(res.usage, {
    promptTokens: 120,
    completionTokens: 4096,
    totalTokens: 4216,
  });
});

test('streamSse handles normal stop, bare incomplete EOF, and in-stream error while preserving partial text', async () => {
  // 1. Normal stop
  globalThis.fetch = async () =>
    sseResponse([
      'data: {"choices":[{"delta":{"content":"All done."},"finish_reason":"stop"}]}\n\n',
      'data: [DONE]\n\n',
    ]);
  const groq = new GroqProvider('gsk_test');
  const normal = await groq.complete({
    model: 'openai/gpt-oss-120b',
    messages: [{ role: 'user', content: 'Hi' }],
    onDelta: () => {},
  });
  assert.equal(normal.ok, true);
  assert.equal(normal.finishReason, 'stop');
  assert.equal(normal.completionOutcome, 'completed');

  // 2. Bare EOF without [DONE] or finish_reason
  globalThis.fetch = async () =>
    sseResponse([
      'data: {"choices":[{"delta":{"content":"Halfway through response..."}}]}\n\n',
    ]);
  const bareEof = await groq.complete({
    model: 'openai/gpt-oss-120b',
    messages: [{ role: 'user', content: 'Hi' }],
    onDelta: () => {},
  });
  assert.equal(bareEof.ok, false);
  assert.equal(bareEof.content, 'Halfway through response...');
  assert.equal(bareEof.finishReason, 'eof');
  assert.equal(bareEof.completionOutcome, 'interrupted');

  // 3. In-stream SSE error after partial text
  globalThis.fetch = async () =>
    sseResponse([
      'data: {"choices":[{"delta":{"content":"Partial before error."}}]}\n\n',
      'data: {"error":{"message":"Upstream stream reset","code":502}}\n\n',
    ]);
  const inStreamErr = await groq.complete({
    model: 'openai/gpt-oss-120b',
    messages: [{ role: 'user', content: 'Hi' }],
    onDelta: () => {},
  });
  assert.equal(inStreamErr.ok, false);
  assert.equal(inStreamErr.content, 'Partial before error.');
  assert.equal(inStreamErr.completionOutcome, 'interrupted');
  assert.match(inStreamErr.error || '', /Upstream stream reset/);
});

test('Direct adapters capture finish_reason in non-streaming JSON responses across Groq, OpenRouter, Ollama, and Custom', async () => {
  globalThis.fetch = async () =>
    jsonResponse({
      model: 'mock-model',
      choices: [{ message: { content: 'Truncated JSON reply' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 10, completion_tokens: 4096, total_tokens: 4106 },
    });

  const groq = new GroqProvider('gsk_test');
  const openrouter = new OpenRouterProvider('sk_or_test');
  const ollama = new OllamaProvider('http://127.0.0.1:11434');
  const custom = new CustomOpenAiProvider({ baseUrl: 'https://integrate.api.nvidia.com/v1', apiKey: 'nvapi-test', modelId: 'deepseek-ai/deepseek-r1' });

  for (const res of [
    await groq.complete({ model: 'openai/gpt-oss-120b', messages: [{ role: 'user', content: 'x' }] }),
    await openrouter.complete({ model: 'nvidia/nemotron-3-ultra-550b-a55b:free', messages: [{ role: 'user', content: 'x' }] }),
    await ollama.complete({ model: 'deepseek-r1:7b', messages: [{ role: 'user', content: 'x' }] }),
    await custom.complete({ model: 'deepseek-ai/deepseek-r1', messages: [{ role: 'user', content: 'x' }] }),
  ]) {
    assert.equal(res.ok, true);
    assert.equal(res.finishReason, 'length');
    assert.equal(res.completionOutcome, 'output_limit');
    assert.equal(res.content, 'Truncated JSON reply');
  }
});

test('User Stop (ABORTED) vs inactivity timeout preserves partial text and distinct outcomes', async () => {
  const encoder = new TextEncoder();

  // User Stop mid-stream
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Partial before stop"}}]}\n\n'));
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } }
    );
  const stopCtrl = new AbortController();
  setTimeout(() => stopCtrl.abort(), 30);
  const api = new FastApiManager('gsk_test', '');
  const stoppedRes = await api.queryModel({
    modelKey: 'gpt-oss-120b',
    prompt: 'Stream until stop',
    signal: stopCtrl.signal,
    onDelta: () => {},
  });
  assert.equal(stoppedRes.ok, false);
  assert.equal(stoppedRes.code, 'ABORTED');
  assert.equal(stoppedRes.completionOutcome, 'stopped');
  assert.equal(stoppedRes.content, 'Partial before stop');

  // Inactivity timeout mid-stream
  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(ctrl) {
          ctrl.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Partial before timeout"}}]}\n\n'));
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } }
    );
  const groq = new GroqProvider('gsk_test');
  const timedOutRes = await groq.complete({
    model: 'openai/gpt-oss-120b',
    messages: [{ role: 'user', content: 'Slow stall' }],
    timeoutMs: 40,
    onDelta: () => {},
  });
  assert.equal(timedOutRes.ok, false);
  assert.equal(timedOutRes.code, 'TIMEOUT');
  assert.equal(timedOutRes.completionOutcome, 'timeout');
  assert.equal(timedOutRes.content, 'Partial before timeout');
});

test('Opt-in 8,192 Long budget applies on verified GPT-OSS 120B, stays 4,096 on Standard & fallback routes, and aligns SpendGuard', async () => {
  assert.equal(supportsLongOutput('gpt-oss-120b'), true);
  assert.equal(supportsLongOutput('gpt-oss-20b'), false);
  assert.equal(resolveEffectiveMaxTokens(getModel('gpt-oss-120b'), undefined, 'standard'), 4096);
  assert.equal(resolveEffectiveMaxTokens(getModel('gpt-oss-120b'), undefined, 'long'), 8192);
  assert.equal(resolveEffectiveMaxTokens(getModel('gpt-oss-20b'), undefined, 'long'), 4096);

  // Verify request payload switches from 4096 (standard) to 8192 (long), then falls back to 4096 on gpt-oss-20b
  const sentMaxTokens = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body || '{}'));
    sentMaxTokens.push({ model: body.model, max_tokens: body.max_tokens });
    if (body.model === 'openai/gpt-oss-120b' && sentMaxTokens.length >= 2) {
      return jsonResponse({ error: { message: 'Model not available' } }, 404);
    }
    return jsonResponse({
      model: body.model,
      choices: [{ message: { content: 'OK' }, finish_reason: 'stop' }],
    });
  };

  const api = new FastApiManager('gsk_test', 'sk_or_test');
  await api.queryModel({ modelKey: 'gpt-oss-120b', prompt: 'Std', responseLength: 'standard' });
  assert.deepEqual(sentMaxTokens[0], { model: 'openai/gpt-oss-120b', max_tokens: 4096 });

  const fallbackRes = await api.queryModel({ modelKey: 'gpt-oss-120b', prompt: 'Long with fallback', responseLength: 'long' });
  assert.equal(fallbackRes.ok, true);
  assert.equal(fallbackRes.usedFallback, true);
  assert.equal(fallbackRes.effectiveMaxTokens, 4096);
  assert.deepEqual(sentMaxTokens[1], { model: 'openai/gpt-oss-120b', max_tokens: 8192 });
  assert.deepEqual(sentMaxTokens[2], { model: 'openai/gpt-oss-20b', max_tokens: 4096 });

  // CloudSpendGuard uses effective ceiling cleanly ($0.016584 ceiling at 8,192 tokens)
  const roomGuard = new CloudSpendGuard({ monthlyCapUsd: 0.02 });
  const r1 = roomGuard.reserveForRequest({ modelKey: 'qwen3-coder', promptChars: 400, responseLength: 'long' });
  assert.equal(r1.allowed, true);
  assert.ok(r1.reservedUsd > 0.015 && r1.reservedUsd < 0.02);
  // Under cap $0.015 -> blocked because 8,192 ceiling exceeds $0.015 even when requested via maxTokens
  const tighterGuard = new CloudSpendGuard({ monthlyCapUsd: 0.015 });
  const rBlocked = tighterGuard.reserveForRequest({ modelKey: 'qwen3-coder', promptChars: 400, maxTokens: 8192 });
  assert.equal(rBlocked.allowed, false);
});

test('CouncilEngine propagates output_limit finish metadata across run() and reviewAnswer()', async () => {
  globalThis.fetch = async () =>
    jsonResponse({
      model: 'mock',
      choices: [{ message: { content: '## Revised Answer\nDraft text...\n\n## What Reviewer Changed\n- Clarified scope' }, finish_reason: 'length' }],
      usage: { prompt_tokens: 50, completion_tokens: 4096, total_tokens: 4146 },
    });

  const api = new FastApiManager('gsk_test', 'sk_or_test');
  const engine = new CouncilEngine(api);

  const councilTurn = await engine.run({
    prompt: 'Analyze system',
    depthMode: 'fast',
    routingPolicy: 'free_cloud',
    memberKeys: ['gpt-oss-120b', 'gpt-oss-20b'],
  });
  assert.equal(councilTurn.completionOutcome, 'output_limit');
  assert.equal(councilTurn.finishReason, 'length');
  assert.equal(councilTurn.contributions[0].completionOutcome, 'output_limit');

  const reviewTurn = await engine.reviewAnswer({
    userPrompt: 'Explain caching',
    candidateAnswer: 'Initial answer',
    routingPolicy: 'free_cloud',
    reviewerModel: 'gpt-oss-120b',
  });
  assert.equal(reviewTurn.completionOutcome, 'output_limit');
  assert.equal(reviewTurn.finishReason, 'length');
});

test('Continuation targeting & fence recovery handle older >12K-char turns and unclosed code fences', () => {
  const longProsePrefix = 'Explanation section.\n'.repeat(800); // > 16,000 chars (>12K history limit)
  const cutoffAnswer = `${longProsePrefix}\n\`\`\`java\npublic class GoogleSearchNGTest {\n    @`;
  assert.equal(findOpenCodeFenceLang(cutoffAnswer), 'java');

  const built = buildContinuationPrompt('Explain TestNG automation setup in Bangla + Java', cutoffAnswer);
  assert.equal(built.openFenceLang, 'java');
  assert.match(built.prompt, /Explain TestNG automation setup in Bangla \+ Java/);
  assert.match(built.prompt, /```java/);
  assert.match(built.prompt, /public class GoogleSearchNGTest/);

  const rawContinuationReply = 'Test\n    public void search() {}\n}\n```';
  const normalized = normalizeFenceContinuation(rawContinuationReply, built.openFenceLang);
  assert.ok(normalized.startsWith('```java\nTest\n'));
});

test('UI components & SessionManager persistence distinguish legacy, live streaming, and confirmed output_limit turns', async () => {
  const dir = tempDir('omnifree-ui-persist-');
  try {
    // Verify SessionManager round-trips completion metadata cleanly
    const sessions = new SessionManager(dir);
    const created = sessions.createSession('Continuation Check');
    sessions.appendTurn(created.id, {
      id: 'turn-1',
      engine: 'gpt-oss-120b',
      routingPolicy: 'free_cloud',
      resolvedModelLabel: 'GPT-OSS 120B (Groq Free)',
      resolvedProvider: 'groq',
      timestamp: new Date().toISOString(),
      userPrompt: 'Generate long TestNG example',
      depthMode: 'fast',
      leadModel: 'chatgpt',
      masterAnswer: 'উদাহরণ\n```java\npublic class GoogleSearchNGTest {\n    @',
      consensusScore: 100,
      quorum: '1/1',
      contributions: [],
      finishReason: 'length',
      completionOutcome: 'output_limit',
      effectiveMaxTokens: 8192,
      status: 'completed',
    });

    const reloaded = sessions.getSession(created.id);
    assert.equal(reloaded?.turns[0].completionOutcome, 'output_limit');
    assert.equal(reloaded?.turns[0].finishReason, 'length');
    assert.equal(reloaded?.turns[0].effectiveMaxTokens, 8192);

    // Bundle MarkdownRenderer, MasterAnswerCard, and ModernComposer via esbuild for true React HTML assertions
    const outDir = path.join(dir, 'bundle');
    const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
    fs.symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'));
    await esbuild.build({
      entryPoints: [
        path.join(root, 'src/renderer/src/components/chat/MarkdownRenderer.tsx'),
        path.join(root, 'src/renderer/src/components/chat/MasterAnswerCard.tsx'),
        path.join(root, 'src/renderer/src/components/chat/ModernComposer.tsx'),
      ],
      outdir: outDir,
      bundle: true,
      platform: 'node',
      format: 'esm',
      packages: 'external',
    });

    const { MarkdownRenderer } = await import(pathToFileURL(path.join(outDir, 'components/chat/MarkdownRenderer.js')).href).catch(
      async () => import(pathToFileURL(path.join(outDir, 'MarkdownRenderer.js')).href)
    );
    const { MasterAnswerCard } = await import(pathToFileURL(path.join(outDir, 'MasterAnswerCard.js')).href);
    const { ModernComposer } = await import(pathToFileURL(path.join(outDir, 'ModernComposer.js')).href);

    // 1. Saved legacy turn with open Java fence and open <think> block WITHOUT finish metadata
    const legacyHtml = renderToStaticMarkup(
      React.createElement(MasterAnswerCard, {
        turn: {
          id: 'legacy-1',
          timestamp: new Date().toISOString(),
          userPrompt: 'Legacy question',
          depthMode: 'fast',
          leadModel: 'chatgpt',
          masterAnswer: '<think>Partial thought without close\n</think>\n\n```java\nclass X {\n  @',
          consensusScore: 100,
          quorum: '1/1',
          contributions: [],
          status: 'completed',
        },
        onContinueTurn: () => {},
      })
    );
    assert.doesNotMatch(legacyHtml, /\(streaming\.\.\.\)/);
    assert.doesNotMatch(legacyHtml, /Output limit reached/);
    assert.doesNotMatch(legacyHtml, /Continue generating/);
    assert.match(legacyHtml, /java \(incomplete block\)/);

    const unclosedThinkSavedHtml = renderToStaticMarkup(
      React.createElement(MarkdownRenderer, {
        content: '<think>Thought cut off without closing tag',
        isStreaming: false,
      })
    );
    assert.doesNotMatch(unclosedThinkSavedHtml, /\(streaming\.\.\.\)/);
    assert.match(unclosedThinkSavedHtml, /Reasoning trace \(incomplete\)/);

    // 2. Live streaming turn shows (streaming...) on unclosed fence and unclosed think block
    const liveHtml = renderToStaticMarkup(
      React.createElement(MarkdownRenderer, {
        content: '<think>Thinking now\n\n```java\nclass Live {',
        isStreaming: true,
      })
    );
    assert.match(liveHtml, /Reasoning trace \(streaming\.\.\.\)/);

    const liveCodeHtml = renderToStaticMarkup(
      React.createElement(MarkdownRenderer, {
        content: '```java\nclass Live {',
        isStreaming: true,
      })
    );
    assert.match(liveCodeHtml, /java \(streaming\.\.\.\)/);

    // 3. Reloaded confirmed output_limit turn shows warning + Continue generating button (disabled when active run)
    const truncatedHtml = renderToStaticMarkup(
      React.createElement(MasterAnswerCard, {
        turn: reloaded.turns[0],
        continuationDisabled: false,
        onContinueTurn: () => {},
      })
    );
    assert.match(truncatedHtml, /Output limit reached/);
    assert.match(truncatedHtml, /8,192-token/);
    assert.match(truncatedHtml, /Continue generating/);
    assert.doesNotMatch(truncatedHtml, /\(streaming\.\.\.\)/);

    const lockedTruncatedHtml = renderToStaticMarkup(
      React.createElement(MasterAnswerCard, {
        turn: reloaded.turns[0],
        continuationDisabled: true,
        onContinueTurn: () => {},
      })
    );
    assert.match(lockedTruncatedHtml, /<button[^>]*disabled=""[^>]*>Continue generating<\/button>/);

    // 4. ModernComposer renders Standard/Long destination budget cleanly
    const composerHtml = renderToStaticMarkup(
      React.createElement(ModernComposer, {
        onSend: () => true,
        selectedEngine: 'gpt-oss-120b',
        routingPolicy: 'free_cloud',
        responseLength: 'long',
      })
    );
    assert.match(composerHtml, /GPT-OSS 120B/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
