import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
  parseInlines,
  parseMarkdown,
} from '../dist-electron/shared/markdown.js';
import {
  extractArtifactsFromMarkdown,
} from '../dist-electron/shared/artifacts.js';
import {
  CUSTOM_ENDPOINT_PRESETS,
  MODEL_CATALOG,
  isLoopbackOllamaUrl,
  isOllamaEngine,
  isPolicyAllowed,
} from '../dist-electron/shared/models.js';
import {
  OllamaProvider,
  normalizeOllamaBaseUrl,
} from '../dist-electron/main/providers/ollama-provider.js';
import { CustomOpenAiProvider } from '../dist-electron/main/providers/custom-provider.js';
import { FastApiManager } from '../dist-electron/main/providers/api-manager.js';
import { CloudSpendGuard } from '../dist-electron/main/billing/cloud-spend-guard.js';
import { CouncilEngine } from '../dist-electron/main/consensus/council-engine.js';
import { ProjectIndexService } from '../dist-electron/main/workspace/project-index.js';
import { ArtifactStore } from '../dist-electron/main/sessions/artifact-store.js';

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

test('OllamaProvider: normalizes baseUrl and discovers local models via /api/tags', async () => {
  assert.equal(normalizeOllamaBaseUrl('127.0.0.1:11434/').url, 'http://127.0.0.1:11434');
  assert.throws(() => normalizeOllamaBaseUrl('ftp://localhost:11434'));

  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'http://127.0.0.1:11434/api/tags');
    return jsonResponse({
      models: [
        {
          name: 'qwen2.5-coder:7b',
          size: 4683075271,
          details: { parameter_size: '7.6B', quantization_level: 'Q4_K_M', family: 'qwen2' },
        },
      ],
    });
  };

  const ollama = new OllamaProvider();
  const status = await ollama.checkStatus();
  assert.equal(status.ok, true);
  assert.equal(status.models.length, 1);
  assert.equal(status.models[0].id, 'qwen2.5-coder:7b');
  assert.equal(status.models[0].parameterSize, '7.6B');
});

test('OllamaProvider: streams SSE deltas and supports user abort', async () => {
  const encoder = new TextEncoder();
  const controller = new AbortController();

  globalThis.fetch = async (_url, init) => {
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(encoder.encode('data: {"model":"llama3.2","choices":[{"delta":{"content":"Offline "}}]}\n\n'));
        setTimeout(() => controller.abort(), 15);
        init.signal.addEventListener('abort', () => {
          try { c.error(new DOMException('aborted', 'AbortError')); } catch {}
        });
      },
    });
    return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };

  const ollama = new OllamaProvider('http://127.0.0.1:11434');
  const seen = [];
  const res = await ollama.complete({
    model: 'llama3.2',
    messages: [{ role: 'user', content: 'hello' }],
    signal: controller.signal,
    onDelta: (d) => seen.push(d),
  });

  assert.equal(seen[0], 'Offline ');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'ABORTED');
});

test('RoutingPolicy: local_only blocks cloud calls and executes offline via Ollama; free_cloud blocks paid escalation', async () => {
  assert.equal(isOllamaEngine('ollama'), true);
  assert.equal(isOllamaEngine('ollama:qwen2.5:7b'), true);
  assert.equal(isPolicyAllowed('local_only', 'ollama', 'free'), true);
  assert.equal(isPolicyAllowed('local_only', 'groq', 'free'), false);
  assert.equal(isPolicyAllowed('free_cloud', 'openrouter', 'pro'), false);
  assert.equal(isPolicyAllowed('paid_cloud', 'openrouter', 'pro'), true);

  let fetchCalls = 0;
  globalThis.fetch = async (url, init) => {
    fetchCalls += 1;
    assert.match(String(url), /^http:\/\/127\.0\.0\.1:11434\//);
    if (String(url).endsWith('/api/tags')) {
      return jsonResponse({ models: [{ name: 'qwen2.5:7b' }] });
    }
    const body = JSON.parse(init.body);
    return jsonResponse({
      model: body.model,
      choices: [{ message: { content: 'Local offline answer' } }],
      usage: { prompt_tokens: 8, completion_tokens: 12, total_tokens: 20 },
    });
  };

  const api = new FastApiManager('groq-key', 'openrouter-key', 'http://127.0.0.1:11434');

  // Cloud model blocked cleanly without hitting network under local_only
  const blockedCloud = await api.queryModel({
    modelKey: 'gpt-oss-120b',
    prompt: 'hi',
    routingPolicy: 'local_only',
  });
  assert.equal(blockedCloud.ok, false);
  assert.equal(blockedCloud.code, 'BAD_REQUEST');
  assert.equal(fetchCalls, 0);

  // Paid model blocked cleanly under free_cloud
  const blockedPaid = await api.queryModel({
    modelKey: 'qwen3-coder',
    prompt: 'hi',
    routingPolicy: 'free_cloud',
  });
  assert.equal(blockedPaid.ok, false);
  assert.equal(blockedPaid.code, 'BAD_REQUEST');
  assert.equal(fetchCalls, 0);

  // Local Ollama runs cleanly end-to-end
  const localOk = await api.queryModel({
    modelKey: 'ollama',
    prompt: 'Summarize locally',
    routingPolicy: 'local_only',
  });
  assert.equal(localOk.ok, true);
  assert.equal(localOk.provider, 'ollama');
  assert.equal(localOk.content, 'Local offline answer');
  assert.ok(fetchCalls >= 2);
});

test('CouncilEngine: local_only policy keeps Council synthesis offline and reviewAnswer parses diffs & uncertainties', async () => {
  const urls = [];
  globalThis.fetch = async (url, init) => {
    urls.push(String(url));
    const body = JSON.parse(init.body);
    const system = body.messages?.[0]?.content || '';
    if (system.includes('peer reviewer')) {
      return jsonResponse({
        model: body.model,
        choices: [{
          message: {
            content: [
              '## Revised Answer',
              'Verified answer with [src/auth.ts:10-20].',
              '',
              '## What Reviewer Changed',
              '- Added explicit token expiry guard check.',
              '- Tightened error handling path.',
              '',
              '## Remaining Uncertainties',
              '- Live Redis rate-limit behavior was not executed.',
            ].join('\n'),
          },
        }],
        usage: { prompt_tokens: 20, completion_tokens: 40, total_tokens: 60 },
      });
    }
    return jsonResponse({
      model: body.model,
      choices: [{ message: { content: 'Local Council offline synthesis.' } }],
    });
  };

  const api = new FastApiManager('groq-key', 'openrouter-key');
  const engine = new CouncilEngine(api);

  const localTurn = await engine.run({
    prompt: 'Check auth guard',
    depthMode: 'fast',
    routingPolicy: 'local_only',
    ollamaModel: 'qwen2.5:7b',
  });
  assert.equal(localTurn.status, 'completed');
  assert.equal(localTurn.resolvedProvider, 'ollama');
  assert.ok(urls.every((u) => u.startsWith('http://127.0.0.1:11434')));

  const review = await engine.reviewAnswer({
    userPrompt: 'Check auth guard',
    candidateAnswer: 'Initial candidate answer',
    routingPolicy: 'local_only',
    ollamaModel: 'qwen2.5:7b',
  });
  assert.equal(review.status, 'completed');
  assert.match(review.masterAnswer, /Verified answer/);
  assert.equal(review.reviewerDiff.length, 2);
  assert.match(review.reviewerDiff[0], /token expiry/);
  assert.equal(review.uncertainties.length, 1);
  assert.equal(review.usage?.totalTokens, 60);
});

test('ProjectIndexService: indexes folder safely, supports Bangla & code search, blocks traversal', () => {
  const root = tempDir('omnifree-ws-');
  const outsideFile = path.join(os.tmpdir(), `outside-secret-${Date.now()}.txt`);
  fs.writeFileSync(outsideFile, 'TOP_SECRET_OUTSIDE', 'utf-8');

  try {
    fs.mkdirSync(path.join(root, 'src'), { recursive: true });
    fs.mkdirSync(path.join(root, 'node_modules', 'pkg'), { recursive: true });
    fs.writeFileSync(
      path.join(root, 'src', 'auth.ts'),
      ['export function verifySession(token: string) {', '  if (!token) return false;', '  return token.startsWith("omni_");', '}'].join('\n'),
      'utf-8'
    );
    fs.writeFileSync(
      path.join(root, 'notes.md'),
      '# প্রকল্প নোট\nবাংলায় প্রমাণ ও সোর্স উদ্ধৃতি পরীক্ষা করা হচ্ছে।\nAuth token validation rules.',
      'utf-8'
    );
    fs.writeFileSync(path.join(root, 'node_modules', 'pkg', 'ignored.js'), 'verifySession("ignored");', 'utf-8');
    fs.writeFileSync(path.join(root, 'binary.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));

    const indexer = new ProjectIndexService();
    const summary = indexer.openProject(root);
    assert.equal(summary.indexedFiles, 2);

    const files = indexer.listFiles();
    assert.ok(files.some((f) => f.relativePath === 'src/auth.ts'));
    assert.ok(!files.some((f) => f.relativePath.includes('node_modules')));

    // Path traversal blocked cleanly
    assert.equal(indexer.resolveSafePath('../outside.txt'), null);
    assert.equal(indexer.readLines(outsideFile, 1, 5).ok, false);

    // Search returns line-cited snippets
    const searchRes = indexer.search('verifySession', 4);
    assert.ok(searchRes.citations.length >= 1);
    assert.equal(searchRes.citations[0].relativePath, 'src/auth.ts');
    assert.ok(searchRes.citations[0].startLine >= 1);

    // Bangla search works cleanly
    const bnRes = indexer.search('প্রকল্প', 4);
    assert.ok(bnRes.citations.some((c) => c.relativePath === 'notes.md'));

    // Context bundle combines attachments + search hits cleanly
    const bundle = indexer.buildContextBundle({
      query: 'verifySession',
      attachments: ['notes.md'],
      maxChars: 1500,
    });
    assert.ok(bundle.citations.some((c) => c.sourceType === 'attachment' && c.relativePath === 'notes.md'));
    assert.ok(bundle.promptPrefix.includes('[notes.md:1-'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    if (fs.existsSync(outsideFile)) fs.unlinkSync(outsideFile);
  }
});

test('ArtifactStore & extractor: extracts diffs/tables/code and versions edits safely', () => {
  const md = [
    '# Refactor Plan',
    '',
    '| Module | Status |',
    '|---|---|',
    '| Shell | Ready |',
    '',
    '```diff',
    '- oldCall()',
    '+ safeCall()',
    '```',
  ].join('\n');

  const candidates = extractArtifactsFromMarkdown(md, 'Fallback');
  assert.ok(candidates.some((c) => c.kind === 'markdown' && c.title === 'Refactor Plan'));
  assert.ok(candidates.some((c) => c.kind === 'diff' && c.content.includes('+ safeCall()')));
  assert.ok(candidates.some((c) => c.kind === 'table' && c.content.includes('| Shell | Ready |')));

  const dir = tempDir('omnifree-artifacts-');
  try {
    const store = new ArtifactStore(dir);
    assert.throws(() => store.saveArtifact({ sessionId: '../escape', title: 'bad', kind: 'markdown', content: 'x' }));

    const v1 = store.saveArtifact({
      sessionId: 'session-1',
      title: 'Patch Spec',
      kind: 'diff',
      content: '+ safeCall()',
      note: 'Initial extract',
    });
    assert.equal(v1.versions.length, 1);

    const v2 = store.saveArtifact({
      id: v1.id,
      sessionId: 'session-1',
      title: 'Patch Spec v2',
      kind: 'diff',
      content: '+ saferCall()',
      note: 'User refinement',
    });
    assert.equal(v2.versions.length, 2);
    assert.equal(store.listArtifacts('session-1')[0].content, '+ saferCall()');

    assert.equal(store.deleteArtifact('session-1', v1.id), true);
    assert.equal(store.listArtifacts('session-1').length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Theme tokens & UI guards: slate WCAG AA palette, Bangla fonts, IME Enter guard, click-to-prefill starters', () => {
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
  const css = fs.readFileSync(path.join(root, 'src/renderer/src/App.css'), 'utf-8');
  assert.match(css, /--omni-bg:\s*#0E131B/i);
  assert.match(css, /--omni-bg:\s*#F6F8FB/i);
  assert.match(css, /--omni-accent-strong:\s*#1D4ED8/i);
  assert.match(css, /Noto Sans Bengali/);

  const composer = fs.readFileSync(path.join(root, 'src/renderer/src/components/chat/ModernComposer.tsx'), 'utf-8');
  assert.match(composer, /isComposing/);
  assert.match(composer, /if\s*\(ok === false\)/);

  const layout = fs.readFileSync(path.join(root, 'src/renderer/src/components/layout/ModernAppLayout.tsx'), 'utf-8');
  assert.doesNotMatch(layout, /Llama 3\.3 70B/);
  assert.match(layout, /setDraftPrompt/);
  assert.match(layout, /showIcon=\{false\}/);
  assert.doesNotMatch(layout, /Models &amp; Settings/);

  const tokens = parseInlines('line1<br>line2<br/>line3');
  assert.equal(tokens.filter((t) => t.type === 'br').length, 2);
});

test('Local-only privacy: blocks remote Ollama URLs and rejects HTTP redirects', async () => {
  assert.equal(isLoopbackOllamaUrl('http://127.0.0.1:11434'), true);
  assert.equal(isLoopbackOllamaUrl('http://localhost:11434'), true);
  assert.equal(isLoopbackOllamaUrl('http://[::1]:11434'), true);
  assert.equal(isLoopbackOllamaUrl('https://remote.ollama.example:11434'), false);
  assert.throws(() => normalizeOllamaBaseUrl('https://remote.ollama.example:11434', true));

  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return new Response(null, { status: 302, headers: { location: 'https://evil.example/steal' } });
  };

  const api = new FastApiManager('', '');

  const remoteBlocked = await api.queryModel({
    modelKey: 'ollama:qwen2.5:7b',
    prompt: 'Keep private',
    routingPolicy: 'local_only',
    ollamaBaseUrl: 'https://remote.ollama.example:11434',
  });
  assert.equal(remoteBlocked.ok, false);
  assert.equal(remoteBlocked.code, 'BAD_REQUEST');
  assert.equal(calls, 0);

  const redirectBlocked = await api.queryModel({
    modelKey: 'ollama:qwen2.5:7b',
    prompt: 'Keep private',
    routingPolicy: 'local_only',
    ollamaBaseUrl: 'http://127.0.0.1:11434',
  });
  assert.equal(redirectBlocked.ok, false);
  assert.equal(redirectBlocked.code, 'BAD_REQUEST');
  assert.match(redirectBlocked.error, /redirect/i);
});

test('ProjectIndexService privacy: blocks .gitignore files, .env.local secrets, and un-authorized external attachments', () => {
  const root = tempDir('omnifree-privacy-ws-');
  const unauthExternal = path.join(os.tmpdir(), `omnifree-unauth-${Date.now()}.txt`);
  const authExternal = path.join(os.tmpdir(), `omnifree-auth-${Date.now()}.txt`);
  fs.writeFileSync(unauthExternal, 'UNAUTHORIZED_EXTERNAL_DATA', 'utf-8');
  fs.writeFileSync(authExternal, 'AUTHORIZED_USER_ATTACHMENT', 'utf-8');

  try {
    fs.writeFileSync(path.join(root, '.gitignore'), 'private.json\nsecret-dir/\n', 'utf-8');
    fs.writeFileSync(path.join(root, 'private.json'), '{"secret":"SHOULD_BE_IGNORED"}', 'utf-8');
    fs.writeFileSync(path.join(root, '.env.local'), 'API_KEY=SHOULD_NEVER_LEAK', 'utf-8');
    fs.writeFileSync(path.join(root, 'public.md'), '# Public Spec\nSafe specification details.', 'utf-8');
    fs.mkdirSync(path.join(root, 'secret-dir'), { recursive: true });
    fs.writeFileSync(path.join(root, 'secret-dir', 'notes.md'), 'HIDDEN_DIR_NOTE', 'utf-8');

    const indexer = new ProjectIndexService();
    indexer.openProject(root);

    assert.equal(indexer.search('SHOULD_BE_IGNORED', 5).citations.length, 0);
    assert.equal(indexer.search('SHOULD_NEVER_LEAK', 5).citations.length, 0);
    assert.equal(indexer.search('HIDDEN_DIR_NOTE', 5).citations.length, 0);
    assert.equal(indexer.readLines('.env.local', 1, 10).ok, false);
    assert.equal(indexer.readLines('private.json', 1, 10).ok, false);

    // Un-authorized external file and .env.local rejected from context bundle
    const blockedBundle = indexer.buildContextBundle({
      query: 'Public Spec',
      attachments: [unauthExternal, '.env.local'],
    });
    assert.ok(blockedBundle.excludedPaths.includes(unauthExternal));
    assert.ok(blockedBundle.excludedPaths.includes('.env.local'));
    assert.ok(!blockedBundle.contextPreview.includes('UNAUTHORIZED_EXTERNAL_DATA'));

    // Explicit main-process picker authorization allows reading the external file
    indexer.authorizeAttachments([authExternal]);
    const allowedBundle = indexer.buildContextBundle({
      query: 'Public Spec',
      attachments: [authExternal],
    });
    assert.ok(allowedBundle.contextPreview.includes('AUTHORIZED_USER_ATTACHMENT'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    if (fs.existsSync(unauthExternal)) fs.unlinkSync(unauthExternal);
    if (fs.existsSync(authExternal)) fs.unlinkSync(authExternal);
  }
});

test('CloudSpendGuard enforces hard cap across concurrent calls and Council answer reviews', async () => {
  let networkCount = 0;
  globalThis.fetch = async () => {
    networkCount += 1;
    await new Promise((r) => setTimeout(r, 25));
    return jsonResponse({
      model: 'qwen/qwen3-coder',
      choices: [{ message: { content: 'Metered response' } }],
      usage: { prompt_tokens: 1000, completion_tokens: 1000, total_tokens: 2000 },
    });
  };

  // Cap $0.015: each 4000-token ceiling reserves ~$0.0082, allowing 1 concurrent request and blocking the 2nd
  const guard = new CloudSpendGuard({ monthlyCapUsd: 0.015 });
  const api = new FastApiManager('groq-key', 'openrouter-key', undefined, guard);

  const [first, second] = await Promise.all([
    api.queryModel({ modelKey: 'qwen3-coder', prompt: 'One', routingPolicy: 'paid_cloud', maxTokens: 4000 }),
    api.queryModel({ modelKey: 'qwen3-coder', prompt: 'Two', routingPolicy: 'paid_cloud', maxTokens: 4000 }),
  ]);

  const results = [first, second];
  const succeeded = results.filter((r) => r.ok);
  const capped = results.filter((r) => !r.ok && /spend cap/i.test(r.error || ''));
  assert.equal(succeeded.length, 1);
  assert.equal(capped.length, 1);
  assert.equal(networkCount, 1);

  // CouncilEngine reviewAnswer also respects hard cap on paid models
  const councilCapGuard = new CloudSpendGuard({ monthlyCapUsd: 0.001, estimatedSpendUsd: 0.001 });
  const apiExhausted = new FastApiManager('groq-key', 'openrouter-key', undefined, councilCapGuard);
  const engine = new CouncilEngine(apiExhausted);
  const reviewRes = await engine.reviewAnswer({
    userPrompt: 'Audit code',
    candidateAnswer: 'Initial draft',
    routingPolicy: 'paid_cloud',
    reviewerModel: 'qwen3-coder',
  });
  assert.equal(reviewRes.status, 'error');
  assert.match(reviewRes.error, /spend cap/i);
});

test('OpenRouter live free models & custom DeepSeek endpoint presets exist cleanly', () => {
  assert.equal(MODEL_CATALOG['nemotron-3.5-super'].modelId, 'nvidia/nemotron-3.5-super-vl:free');
  assert.equal(MODEL_CATALOG['nemotron-3.5-super'].tier, 'free');
  assert.equal(MODEL_CATALOG['nemotron-3.5-lightning'].modelId, 'nvidia/nemotron-3.5-lightning:free');
  assert.equal(MODEL_CATALOG['nemotron-nano-reasoning'].modelId, 'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free');
  assert.equal(MODEL_CATALOG['gemma-26b'].modelId, 'google/gemma-4-26b-a4b-it:free');
  assert.equal(MODEL_CATALOG['ernie-5.5-flash'].modelId, 'baidu/ernie-5.5-flash-preview:free');
  assert.equal(MODEL_CATALOG['deepseek-v4.1-flash'].modelId, 'deepseek/deepseek-v4.1-flash-1017');
  assert.equal(MODEL_CATALOG['deepseek-v4.1-flash'].tier, 'pro');

  assert.equal(CUSTOM_ENDPOINT_PRESETS.nvidia_nim.baseUrl, 'https://integrate.api.nvidia.com/v1');
  assert.equal(CUSTOM_ENDPOINT_PRESETS.nvidia_nim.defaultModelId, 'deepseek-ai/deepseek-r1');
  assert.equal(CUSTOM_ENDPOINT_PRESETS.nvidia_nim.isPaid, false);
  assert.equal(CUSTOM_ENDPOINT_PRESETS.github_models.baseUrl, 'https://models.inference.ai.azure.com');
  assert.equal(CUSTOM_ENDPOINT_PRESETS.github_models.defaultModelId, 'DeepSeek-R1');
  assert.equal(CUSTOM_ENDPOINT_PRESETS.deepseek_direct.isPaid, true);
});

test('CustomOpenAiProvider: 404 /models falls back to /chat/completions probe, streams SSE, and enforces local_only loopback', async () => {
  let calledUrls = [];
  globalThis.fetch = async (url, init) => {
    const target = String(url);
    calledUrls.push(`${init?.method || 'GET'} ${target}`);
    if (target.endsWith('/models')) {
      return jsonResponse({ error: { message: 'Not Found' } }, 404);
    }
    const bodyText = String(init?.body || '');
    if (bodyText.includes('"stream":true')) {
      const sse = [
        'data: {"choices":[{"delta":{"content":"<think>Step 1</think>"}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"DeepSeek Answer"}}]}\n\n',
        'data: [DONE]\n\n',
      ].join('');
      return new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } });
    }
    return jsonResponse({
      model: 'DeepSeek-R1',
      choices: [{ message: { content: 'OK' } }],
      usage: { prompt_tokens: 4, completion_tokens: 1, total_tokens: 5 },
    });
  };

  const custom = new CustomOpenAiProvider({
    baseUrl: 'https://models.inference.ai.azure.com',
    apiKey: 'github_pat_test',
    modelId: 'DeepSeek-R1',
  });

  const probe = await custom.testConnection();
  assert.equal(probe.ok, true);
  assert.deepEqual(probe.models, ['DeepSeek-R1']);
  assert.ok(calledUrls.some((u) => u === 'GET https://models.inference.ai.azure.com/models'));
  assert.ok(calledUrls.some((u) => u === 'POST https://models.inference.ai.azure.com/chat/completions'));

  const chunks = [];
  const res = await custom.complete({
    model: 'DeepSeek-R1',
    messages: [{ role: 'user', content: 'Say hi' }],
    onDelta: (d) => chunks.push(d),
  });
  assert.equal(res.ok, true);
  assert.equal(res.content, '<think>Step 1</think>DeepSeek Answer');
  assert.deepEqual(chunks, ['<think>Step 1</think>', 'DeepSeek Answer']);

  // local_only enforcement via FastApiManager rejects remote custom URLs without fetching
  let remoteFetched = false;
  globalThis.fetch = async () => {
    remoteFetched = true;
    return jsonResponse({});
  };
  const api = new FastApiManager();
  api.updateCustomProvider({
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    apiKey: 'nvapi-test',
    modelId: 'deepseek-ai/deepseek-r1',
  });
  const blockedLocal = await api.queryModel({
    modelKey: 'custom',
    prompt: 'Leak check',
    routingPolicy: 'local_only',
  });
  assert.equal(blockedLocal.ok, false);
  assert.equal(remoteFetched, false);
  assert.match(blockedLocal.error || '', /Local only mode blocks remote endpoint/i);
});

test('OllamaProvider.pullModel: pulls on loopback /api/pull and blocks remote URLs when requireLoopback is true', async () => {
  let pulledBody = null;
  globalThis.fetch = async (url, init) => {
    assert.equal(String(url), 'http://127.0.0.1:11434/api/pull');
    assert.equal(init?.redirect, 'manual');
    pulledBody = JSON.parse(String(init?.body || '{}'));
    return jsonResponse({ status: 'success' });
  };

  const provider = new OllamaProvider();
  const okPull = await provider.pullModel('deepseek-r1:7b', 'http://127.0.0.1:11434', true);
  assert.equal(okPull.ok, true);
  assert.equal(pulledBody?.name, 'deepseek-r1:7b');
  assert.equal(pulledBody?.stream, false);

  const remoteBlocked = await provider.pullModel('deepseek-r1:7b', 'http://192.168.1.50:11434', true);
  assert.equal(remoteBlocked.ok, false);
  assert.match(remoteBlocked.error || '', /loopback/i);
});

test('parseMarkdown parses closed and streaming unclosed <think> blocks for DeepSeek-R1', () => {
  const closed = parseMarkdown('<think>\nFirst evaluate constraint A.\n</think>\n\n**Final answer**: 42');
  assert.equal(closed[0].type, 'think');
  assert.equal(closed[0].unclosed, false);
  assert.match(closed[0].content, /constraint A/);
  assert.equal(closed[1].type, 'paragraph');

  const streaming = parseMarkdown('<think>Working through step 1...');
  assert.equal(streaming[0].type, 'think');
  assert.equal(streaming[0].unclosed, true);
  assert.match(streaming[0].content, /step 1/);
});
