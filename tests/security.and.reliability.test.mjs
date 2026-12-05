import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { ApiError, fetchJson, streamSse } from '../dist-electron/main/providers/http-client.js';
import { AntigravityBridge } from '../dist-electron/main/bridge/antigravity-bridge.js';
import { StripeBillingService } from '../dist-electron/main/billing/stripe-service.js';
import { SecretStore, maskSecret } from '../dist-electron/main/security/secret-store.js';
import { SessionManager } from '../dist-electron/main/sessions/session-manager.js';
import { CouncilEngine, buildBoundedHistoryMessages } from '../dist-electron/main/consensus/council-engine.js';
import { FastApiManager } from '../dist-electron/main/providers/api-manager.js';
import { parseMarkdown, parseInlines, sanitizeLinkHref } from '../dist-electron/shared/markdown.js';
import { spawnSync } from 'node:child_process';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// ---------------------------------------------------------------------------
// 1. HTTP Cancellation & Timeout After Headers Arrive
// ---------------------------------------------------------------------------
test('HTTP abort after headers arrive cancels fetchJson body read', async () => {
  const controller = new AbortController();
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: () => new Promise(() => {}), // hangs after headers arrive
  });

  setTimeout(() => controller.abort(), 30);
  await assert.rejects(
    fetchJson({ url: 'https://example.test/slow-json', signal: controller.signal, retries: 0, timeoutMs: 5000 }),
    (err) => err instanceof ApiError && err.code === 'ABORTED'
  );
});

test('HTTP timeout after headers arrive cancels fetchJson body read', async () => {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    headers: new Headers({ 'content-type': 'application/json' }),
    json: () => new Promise(() => {}),
  });

  await assert.rejects(
    fetchJson({ url: 'https://example.test/timeout-json', retries: 0, timeoutMs: 40 }),
    (err) => err instanceof ApiError && err.code === 'TIMEOUT'
  );
});

test('HTTP abort after headers arrive cancels streamSse mid-stream', async () => {
  const encoder = new TextEncoder();
  const controller = new AbortController();
  let cancelled = false;

  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(streamController) {
          streamController.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"Part1"}}]}\n\n'));
          // Keep stream open without closing or sending [DONE]
        },
        cancel() {
          cancelled = true;
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } }
    );

  const deltas = [];
  setTimeout(() => controller.abort(), 40);

  await assert.rejects(
    streamSse({
      url: 'https://example.test/slow-sse',
      signal: controller.signal,
      timeoutMs: 5000,
      retries: 0,
      onDelta: (d) => deltas.push(d),
    }),
    (err) => err instanceof ApiError && err.code === 'ABORTED'
  );
  assert.deepEqual(deltas, ['Part1']);
  assert.equal(cancelled, true);
});

test('HTTP timeout after headers arrive cancels streamSse mid-stream', async () => {
  const encoder = new TextEncoder();
  let cancelled = false;

  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        start(streamController) {
          streamController.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"First"}}]}\n\n'));
        },
        cancel() {
          cancelled = true;
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } }
    );

  await assert.rejects(
    streamSse({
      url: 'https://example.test/timeout-sse',
      timeoutMs: 45,
      retries: 0,
      onDelta: () => {},
    }),
    (err) => err instanceof ApiError && err.code === 'TIMEOUT'
  );
  assert.equal(cancelled, true);
});

test('HTTP streamSse resets idle timeout as chunks arrive for long local generations', async () => {
  const encoder = new TextEncoder();

  globalThis.fetch = async () =>
    new Response(
      new ReadableStream({
        async start(streamController) {
          for (const part of ['Step1 ', 'Step2 ', 'Step3 ', 'Done']) {
            await new Promise((r) => setTimeout(r, 25));
            streamController.enqueue(encoder.encode(`data: {"choices":[{"delta":{"content":"${part}"}}]}\n\n`));
          }
          streamController.enqueue(encoder.encode('data: [DONE]\n\n'));
          streamController.close();
        },
      }),
      { status: 200, headers: { 'content-type': 'text/event-stream' } }
    );

  // Total stream takes >100ms, while timeoutMs=60ms only triggers if no chunk arrives for 60ms.
  const deltas = [];
  const res = await streamSse({
    url: 'https://example.test/long-active-sse',
    timeoutMs: 60,
    retries: 0,
    onDelta: (d) => deltas.push(d),
  });
  assert.equal(res.content, 'Step1 Step2 Step3 Done');
  assert.deepEqual(deltas, ['Step1 ', 'Step2 ', 'Step3 ', 'Done']);
});

// ---------------------------------------------------------------------------
// 2. Antigravity Bridge Security & Per-Request Isolation
// ---------------------------------------------------------------------------
test('Bridge: legacy DOM requests disabled by default', async () => {
  const ws = makeTempDir('omnifree-bridge-off-');
  const bridge = new AntigravityBridge(ws);
  let emitted = 0;
  bridge.on('prompt:requested', () => {
    emitted += 1;
  });

  try {
    assert.equal(bridge.isLegacyDomEnabled(), false);
    const reqFile = path.join(ws, '.orchestrator', 'bridge', 'prompt_request.json');
    fs.writeFileSync(
      reqFile,
      JSON.stringify({ id: 'req-off-1', providerId: 'chatgpt', action: 'evaluate', script: 'alert(1)', timestamp: new Date().toISOString() })
    );
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(emitted, 0);
  } finally {
    bridge.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('Bridge (legacy opt-in): rejects stale requests on startup and isolates concurrent per-request IDs', async () => {
  const ws = makeTempDir('omnifree-bridge-on-');
  const bridgeDir = path.join(ws, '.orchestrator', 'bridge');
  const reqDir = path.join(bridgeDir, 'requests');
  fs.mkdirSync(reqDir, { recursive: true });

  // Pre-existing stale request before startup
  fs.writeFileSync(
    path.join(reqDir, 'stale-1.json'),
    JSON.stringify({ id: 'stale-1', providerId: 'chatgpt', prompt: 'old', timestamp: new Date(Date.now() - 10000).toISOString() })
  );

  const bridge = new AntigravityBridge(ws, { enableLegacyDom: true });
  const received = [];
  bridge.on('prompt:requested', (req) => received.push(req.id));

  try {
    await new Promise((r) => setTimeout(r, 100));
    assert.deepEqual(received, []);

    // Write two concurrent new requests cleanly
    fs.writeFileSync(
      path.join(reqDir, 'req-a.json'),
      JSON.stringify({ id: 'req-a', providerId: 'chatgpt', prompt: 'first', timestamp: new Date().toISOString() })
    );
    fs.writeFileSync(
      path.join(reqDir, 'req-b.json'),
      JSON.stringify({ id: 'req-b', providerId: 'gemini', prompt: 'second', timestamp: new Date().toISOString() })
    );

    await new Promise((r) => setTimeout(r, 1700));
    assert.equal(received.includes('req-a'), true);
    assert.equal(received.includes('req-b'), true);
    assert.equal(received.includes('stale-1'), false);

    bridge.publishPromptResponse({ id: 'req-a', providerId: 'chatgpt', ok: true, response: 'A', timestamp: new Date().toISOString() });
    bridge.publishPromptResponse({ id: 'req-b', providerId: 'gemini', ok: true, response: 'B', timestamp: new Date().toISOString() });
    const respA = JSON.parse(fs.readFileSync(path.join(bridgeDir, 'responses', 'req-a.json'), 'utf-8'));
    const respB = JSON.parse(fs.readFileSync(path.join(bridgeDir, 'responses', 'req-b.json'), 'utf-8'));
    assert.equal(respA.response, 'A');
    assert.equal(respB.response, 'B');
  } finally {
    bridge.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 3. Billing Credit Reservation, Settlement, Release & Demo Licensing
// ---------------------------------------------------------------------------
test('Billing: atomic credit reserve, release on failure, settle on success', () => {
  const dir = makeTempDir('omnifree-billing-');
  try {
    fs.writeFileSync(
      path.join(dir, 'billing_status.json'),
      JSON.stringify({ isSubscribed: false, tier: 'free', planName: 'Demo Pack', creditsRemaining: 1 })
    );

    const billing = new StripeBillingService(dir);
    assert.equal(billing.getStatus().creditsRemaining, 1);

    // Concurrent attempt: only q1 can reserve the single credit
    const r1 = billing.reserveCredit('q1');
    const r2 = billing.reserveCredit('q2');
    assert.deepEqual(r1, { ok: true, reserved: true });
    assert.deepEqual(r2, { ok: false, reserved: false });
    assert.equal(billing.getStatus().creditsRemaining, 0);

    // Failure/abort releases q1 credit back
    billing.releaseCredit('q1');
    assert.equal(billing.getStatus().creditsRemaining, 1);

    // Next attempt succeeds and settles permanently
    const r3 = billing.reserveCredit('q3');
    assert.equal(r3.ok, true);
    billing.settleCredit('q3');
    billing.releaseCredit('q3'); // idempotent
    assert.equal(billing.getStatus().creditsRemaining, 0);

    const billingReloaded = new StripeBillingService(dir);
    assert.equal(billingReloaded.getStatus().creditsRemaining, 0);

    // Demo license activation
    const activated = billingReloaded.verifyLicense('COUNCIL-PRO-DEMO');
    assert.equal(activated.ok, true);
    assert.equal(billingReloaded.hasCouncilAccess(), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 4. SecretStore safeStorage Migration & Keyring-Unavailable Memory Fallback
// ---------------------------------------------------------------------------
test('SecretStore: encrypts secrets, migrates legacy file, removes plaintext only on success', () => {
  const dir = makeTempDir('omnifree-secrets-enc-');
  try {
    const legacySettings = path.join(dir, 'legacy-settings.json');
    fs.writeFileSync(
      legacySettings,
      JSON.stringify({ theme: 'dark', groqApiKey: 'gsk_test_1234567890', openrouterApiKey: 'sk-or-v1-abcdef9999' })
    );

    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => 'gnome_libsecret',
      encryptString: (text) => Buffer.from(`ENC:${text}`, 'utf-8'),
      decryptString: (buf) => buf.toString('utf-8').replace(/^ENC:/, ''),
    };

    const store = new SecretStore({ storageDir: dir, platform: 'linux', safeStorage: mockSafeStorage });
    assert.equal(store.isPersistent(), true);

    const migration = store.migrateFromLegacySettings(legacySettings);
    assert.equal(migration.cleanedLegacyFile, true);
    assert.deepEqual(migration.migrated, ['groqApiKey', 'openrouterApiKey']);
    assert.equal(store.getSecret('groqApiKey'), 'gsk_test_1234567890');
    assert.equal(maskSecret(store.getSecret('groqApiKey')), 'gsk_...7890');

    // Legacy file keeps non-secret settings without plaintext keys
    const cleanedLegacy = JSON.parse(fs.readFileSync(legacySettings, 'utf-8'));
    assert.equal(cleanedLegacy.theme, 'dark');
    assert.equal('groqApiKey' in cleanedLegacy, false);
    assert.equal('openrouterApiKey' in cleanedLegacy, false);

    // Secrets file never stores raw plaintext
    const rawCipherFile = fs.readFileSync(path.join(dir, 'omnifree-secrets.json'), 'utf-8');
    assert.equal(rawCipherFile.includes('gsk_test_1234567890'), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SecretStore: Linux keyring unavailable keeps keys in memory and warns without deleting legacy file', () => {
  const dir = makeTempDir('omnifree-secrets-mem-');
  try {
    const legacySettings = path.join(dir, 'legacy-settings.json');
    fs.writeFileSync(legacySettings, JSON.stringify({ theme: 'midnight', groqApiKey: 'gsk_mem_only_5555' }));

    const mockBasicText = {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => 'basic_text',
      encryptString: (t) => Buffer.from(t),
      decryptString: (b) => b.toString('utf-8'),
    };

    const store = new SecretStore({ storageDir: dir, platform: 'linux', safeStorage: mockBasicText });
    assert.equal(store.isPersistent(), false);
    assert.match(store.getStatus().warning || '', /memory/i);

    const migration = store.migrateFromLegacySettings(legacySettings);
    assert.equal(migration.cleanedLegacyFile, false);
    assert.equal(store.getSecret('groqApiKey'), 'gsk_mem_only_5555');
    assert.equal(fs.existsSync(path.join(dir, 'omnifree-secrets.json')), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SessionManager preserves legacy chats into new storage directory', () => {
  const root = makeTempDir('omnifree-sessions-');
  try {
    const legacyDir = path.join(root, '.orchestrator', 'sessions');
    const newDir = path.join(root, 'userData', 'sessions');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(
      path.join(legacyDir, 'session-1.json'),
      JSON.stringify({ id: 'session-1', title: 'Old Chat', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', turns: [] })
    );

    const manager = new SessionManager(newDir, legacyDir);
    const list = manager.listSessions();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, 'session-1');
    assert.equal(fs.existsSync(path.join(newDir, 'session-1.json')), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// ---------------------------------------------------------------------------
// 5. Bounded Conversation History & Council Forwarding
// ---------------------------------------------------------------------------
test('History builder bounds turns and CouncilEngine forwards history to members', async () => {
  const session = {
    id: 's1',
    title: 'History Test',
    createdAt: '2026-12-05T00:00:00Z',
    updatedAt: '2026-12-05T00:00:00Z',
    turns: [
      { id: 't1', timestamp: '', userPrompt: 'First question', depthMode: 'fast', leadModel: 'chatgpt', masterAnswer: 'First answer', consensusScore: 90, quorum: '3/3', contributions: [], status: 'completed' },
      { id: 't2', timestamp: '', userPrompt: 'Failed question', depthMode: 'fast', leadModel: 'chatgpt', masterAnswer: '', consensusScore: 0, quorum: '0/0', contributions: [], status: 'error' },
      { id: 't3', timestamp: '', userPrompt: 'Second question', depthMode: 'fast', leadModel: 'chatgpt', masterAnswer: 'Second answer', consensusScore: 92, quorum: '3/3', contributions: [], status: 'completed' },
    ],
  };

  const history = buildBoundedHistoryMessages(session, 6, 12000);
  assert.deepEqual(history, [
    { role: 'user', content: 'First question' },
    { role: 'assistant', content: 'First answer' },
    { role: 'user', content: 'Second question' },
    { role: 'assistant', content: 'Second answer' },
  ]);

  const seenBodies = [];
  globalThis.fetch = async (_url, init) => {
    const body = JSON.parse(init.body);
    seenBodies.push(body);
    return new Response(
      JSON.stringify({ model: body.model, choices: [{ message: { content: 'Follow-up answer' } }] }),
      { status: 200, headers: { 'content-type': 'application/json' } }
    );
  };

  const api = new FastApiManager('groq-key', 'openrouter-key');
  const engine = new CouncilEngine(api);
  const turn = await engine.run({
    prompt: 'Third follow-up',
    history,
    depthMode: 'fast',
    keys: { groqKey: 'groq-key', openrouterKey: 'openrouter-key' },
  });

  assert.equal(turn.status, 'completed');
  // Member requests carry [system, ...history, current user]
  const memberMessages = seenBodies[0].messages;
  assert.equal(memberMessages[1].content, 'First question');
  assert.equal(memberMessages[2].content, 'First answer');
  assert.equal(memberMessages[memberMessages.length - 1].content, 'Third follow-up');
});

test('History builder strictly honors maxChars even on oversized turns', () => {
  const oversized = {
    id: 's-big',
    title: 'Big',
    createdAt: '',
    updatedAt: '',
    turns: [
      {
        id: 't-big',
        timestamp: '',
        userPrompt: 'Q '.repeat(4000),
        depthMode: 'fast',
        leadModel: 'chatgpt',
        masterAnswer: 'A '.repeat(5000),
        consensusScore: 90,
        quorum: '3/3',
        contributions: [],
        status: 'completed',
      },
    ],
  };

  const history = buildBoundedHistoryMessages(oversized, 6, 12000);
  const totalChars = history.reduce((sum, msg) => sum + msg.content.length, 0);
  assert.ok(totalChars <= 12000, `Expected <= 12000 chars, got ${totalChars}`);
});

test('SecretStore deferInit initializes cleanly on initialize() and testProvider does not mutate stored key', async () => {
  const dir = makeTempDir('omnifree-secrets-defer-');
  try {
    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      getSelectedStorageBackend: () => 'gnome_libsecret',
      encryptString: (text) => Buffer.from(`ENC:${text}`, 'utf-8'),
      decryptString: (buf) => buf.toString('utf-8').replace(/^ENC:/, ''),
    };

    const store = new SecretStore({ storageDir: dir, platform: 'linux', safeStorage: mockSafeStorage, deferInit: true });
    assert.equal(store.isInitialized(), false);
    const status = store.initialize();
    assert.equal(status.persistent, true);

    store.setSecret('groqApiKey', 'saved-key-1');
    const reloaded = new SecretStore({ storageDir: dir, platform: 'linux', safeStorage: mockSafeStorage, deferInit: true });
    reloaded.initialize();
    assert.equal(reloaded.getSecret('groqApiKey'), 'saved-key-1');

    // testProvider must keep unsaved test key strictly scoped to listModels()
    const seenAuth = [];
    globalThis.fetch = async (_url, init) => {
      seenAuth.push(init?.headers?.Authorization);
      if (init?.method === 'GET') {
        return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-oss-120b' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ model: 'openai/gpt-oss-120b', choices: [{ message: { content: 'ok' } }] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    };

    const api = new FastApiManager('saved-key-1', '');
    await api.testProvider('groq', 'unsaved-temporary-test-key');
    await api.queryModel({ modelKey: 'gpt-oss-120b', prompt: 'verify key untouched' });
    assert.deepEqual(seenAuth, ['Bearer unsaved-temporary-test-key', 'Bearer saved-key-1']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Council cancellation mid-flight returns status=cancelled without fallback completion or credit charge', async () => {
  const dir = makeTempDir('omnifree-cancel-council-');
  try {
    fs.writeFileSync(
      path.join(dir, 'billing_status.json'),
      JSON.stringify({ isSubscribed: false, tier: 'free', planName: 'Demo', creditsRemaining: 1 })
    );
    const billing = new StripeBillingService(dir);
    const reservation = billing.reserveCredit('q-cancel');
    assert.equal(reservation.ok, true);

    const controller = new AbortController();
    globalThis.fetch = async (_url, init) => {
      const body = JSON.parse(init.body);
      if (body.model === 'openai/gpt-oss-120b') {
        // First member succeeds, then user hits Stop before synthesis/other members finish
        controller.abort();
        return new Response(JSON.stringify({ model: body.model, choices: [{ message: { content: 'Draft 1' } }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      return new Promise((_res, reject) => {
        init.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      });
    };

    const api = new FastApiManager('groq-key', 'openrouter-key');
    const engine = new CouncilEngine(api);
    const turn = await engine.run({
      prompt: 'Cancel test',
      depthMode: 'fast',
      keys: { groqKey: 'groq-key', openrouterKey: 'openrouter-key' },
      signal: controller.signal,
    });

    assert.equal(turn.status, 'cancelled');
    if (turn.status !== 'completed') {
      billing.releaseCredit('q-cancel');
    }
    assert.equal(billing.getStatus().creditsRemaining, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SessionManager keeps deleted migrated chats deleted across restarts', () => {
  const root = makeTempDir('omnifree-sessions-del-');
  try {
    const legacyDir = path.join(root, '.orchestrator', 'sessions');
    const newDir = path.join(root, 'userData', 'sessions');
    fs.mkdirSync(legacyDir, { recursive: true });
    fs.writeFileSync(
      path.join(legacyDir, 'session-old.json'),
      JSON.stringify({ id: 'session-old', title: 'Legacy Chat', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-01T00:00:00Z', turns: [] })
    );

    const m1 = new SessionManager(newDir, legacyDir);
    assert.equal(m1.listSessions().length, 1);
    assert.equal(m1.deleteSession('session-old'), true);
    assert.equal(m1.listSessions().length, 0);

    // Recreate SessionManager pointing at same legacyDir -> deleted migrated chat must NOT return
    const m2 = new SessionManager(newDir, legacyDir);
    assert.equal(m2.listSessions().length, 0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Session IDs cannot read or delete settings outside the session directory', () => {
  const root = makeTempDir('omnifree-session-boundary-');
  try {
    const manager = new SessionManager(root);
    const settingsPath = path.join(root, 'settings.json');
    fs.writeFileSync(settingsPath, '{}');

    assert.equal(manager.getSession('../settings'), null);
    assert.equal(manager.deleteSession('../settings'), false);
    assert.equal(fs.existsSync(settingsPath), true);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('MCP server hides and disables orchestrator_ask_provider when legacy DOM bridge is off', () => {
  const ws = makeTempDir('omnifree-mcp-off-');
  const bridge = new AntigravityBridge(ws); // legacy DOM off by default; writes status.json
  try {
    const rpcInput = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }),
      JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'orchestrator_ask_provider', arguments: { providerId: 'chatgpt', prompt: 'hi' } },
      }),
    ].join('\n') + '\n';

    const res = spawnSync(process.execPath, [path.resolve('scripts/antigravity-mcp-server.mjs')], {
      cwd: ws,
      input: rpcInput,
      encoding: 'utf-8',
      env: { ...process.env, ORCHESTRATOR_WORKSPACE: ws, OMNIFREE_ENABLE_LEGACY_DOM: '0' },
      timeout: 5000,
    });

    assert.ifError(res.error);
    assert.equal(res.status, 0, res.stderr);
    const messages = res.stdout.trim().split('\n').map((line) => JSON.parse(line));
    const listResp = messages.find((m) => m.id === 2);
    const toolNames = listResp.result.tools.map((t) => t.name);
    assert.equal(toolNames.includes('orchestrator_ask_provider'), false);

    const callResp = messages.find((m) => m.id === 3);
    const payload = JSON.parse(callResp.result.content[0].text);
    assert.equal(payload.ok, false);
    assert.equal(payload.disabled, true);
  } finally {
    bridge.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('Markdown parser handles GFM tables, lists, quotes, unclosed code fences, and sanitizes links', () => {
  const md = [
    '# Heading 1',
    '',
    'Text with **bold**, *italic*, `inline()`, [Safe](https://example.com), [XSS](javascript:alert(1)), and <script>raw()</script>.',
    '',
    '> Quoted line',
    '',
    '- Item 1',
    '- Item 2',
    '',
    '| Col A | Col B |',
    '| :--- | :--- |',
    '| 1 | 2 |',
    '',
    '```ts',
    'const x = 1; // unclosed mid-stream',
  ].join('\n');

  const blocks = parseMarkdown(md);
  assert.equal(blocks[0].type, 'heading');
  assert.equal(blocks[1].type, 'paragraph');
  const linkTokens = blocks[1].inlines.filter((t) => t.type === 'link');
  assert.equal(linkTokens.length, 1);
  assert.equal(linkTokens[0].href, 'https://example.com/');
  assert.equal(sanitizeLinkHref('javascript:alert(1)'), null);
  assert.equal(sanitizeLinkHref('data:text/html,hi'), null);
  assert.equal(blocks.some((b) => b.type === 'blockquote'), true);
  assert.equal(blocks.some((b) => b.type === 'list'), true);
  assert.equal(blocks.some((b) => b.type === 'table'), true);
  const codeBlock = blocks.find((b) => b.type === 'code');
  assert.ok(codeBlock);
  assert.equal(codeBlock.lang, 'ts');
  assert.equal(codeBlock.unclosed, true);
  assert.ok(parseInlines('<img src=x onerror=1>').every((t) => t.type === 'text'));
});
