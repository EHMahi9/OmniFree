import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { MemoryStore, MAX_FORMATTED_MEMORY_CONTEXT_CHARS } from '../dist-electron/main/memory/memory-store.js';
import {
  buildPreviewResult,
  prepareOutboundRequest,
  runPreparedQuery,
  runPreparedReview,
} from '../dist-electron/main/memory/outbound-policy.js';
import { SessionManager } from '../dist-electron/main/sessions/session-manager.js';
import {
  ProjectIndexService,
  normalizeProjectRoot,
  tokenizeQuery,
} from '../dist-electron/main/workspace/project-index.js';
import { FastApiManager } from '../dist-electron/main/providers/api-manager.js';
import { CouncilEngine, isTurnLocalOnly } from '../dist-electron/main/consensus/council-engine.js';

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

function sseResponse(text, model = 'mock-model', finishReason = 'stop') {
  const encoder = new TextEncoder();
  const frames = [
    `data: ${JSON.stringify({ model, choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n`,
    `data: ${JSON.stringify({ model, choices: [{ delta: {}, finish_reason: finishReason }], usage: { prompt_tokens: 40, completion_tokens: 16, total_tokens: 56 } })}\n\n`,
    'data: [DONE]\n\n',
  ];
  return new Response(
    new ReadableStream({
      start(controller) {
        for (const frame of frames) controller.enqueue(encoder.encode(frame));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } }
  );
}

function mockCompletionResponse(init, text, model = 'mock-model') {
  try {
    const parsed = typeof init?.body === 'string' ? JSON.parse(init.body) : null;
    if (parsed?.stream) {
      return sseResponse(text, parsed.model || model);
    }
  } catch {}
  return jsonResponse({
    id: 'chatcmpl-mock',
    model,
    choices: [{ message: { content: text }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 },
  });
}

function makeRuntime(dataDir, projectIndex, fastApiManager) {
  const sessionManager = new SessionManager(path.join(dataDir, 'sessions'));
  const memoryStore = new MemoryStore(dataDir);
  const councilEngine = new CouncilEngine(fastApiManager);
  return {
    sessionManager,
    projectIndex,
    memoryStore,
    fastApiManager,
    councilEngine,
    settings: {
      routingPolicy: 'free_cloud',
      ollamaBaseUrl: 'http://127.0.0.1:11434',
      ollamaModel: 'llama3.2',
      customBaseUrl: 'https://integrate.api.nvidia.com/v1',
      customModelId: 'deepseek-ai/deepseek-r1',
      customIsPaid: false,
      defaultDepthMode: 'fast',
      defaultLeadModel: 'chatgpt',
      memoryEnabled: true,
    },
    keys: {
      groqKey: 'gsk_test_mock_key_12345',
      openrouterKey: 'sk-or-v1-test_mock_key_12345',
      customKey: '',
    },
  };
}

test('Chained transitive privacy gate: local Turn A -> loopback free_cloud Turn B -> cloud chat/Continue/Peer Review/Council exclude all private markers', async () => {
  const dataDir = tempDir('omnifree-mem-chain-');
  const fastApi = new FastApiManager('gsk_test_mock_key_12345', 'sk-or-v1-test_mock_key_12345', 'http://127.0.0.1:11434');
  const projectIndex = new ProjectIndexService();
  const runtime = makeRuntime(dataDir, projectIndex, fastApi);

  const memSave = runtime.memoryStore.saveMemory({
    title: 'Private Architecture Secret',
    content: 'CANARY_MEM_9981 internal settlement key formula alpha',
    scope: 'global',
    visibility: 'local_only',
    tags: ['settlement', 'canary'],
  });
  assert.equal(memSave.ok, true);
  assert.equal(memSave.item?.visibility, 'local_only');

  const session = runtime.sessionManager.createSession('Privacy Chain Test');
  const capturedCalls = [];

  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    capturedCalls.push({ url: urlStr, bodyText });

    if (urlStr.includes('127.0.0.1:11434')) {
      if (capturedCalls.length === 1) {
        return mockCompletionResponse(init, 'Local result DERIVED_A_7742 based on your private formula.', 'llama3.2');
      }
      return mockCompletionResponse(init, 'Chained local output CHAINED_B_5519 extending the summary.', 'llama3.2');
    }

    return mockCompletionResponse(init, 'Cloud safe output.', 'mock');
  };

  // Turn A: Loopback Ollama under free_cloud uses local_only memory
  const turnARes = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'ollama:llama3.2',
    routingPolicy: 'free_cloud',
    prompt: 'Explain the settlement formula note.',
  });
  assert.equal(turnARes.ok, true);
  assert.equal(turnARes.containsLocalOnlyContext, true);
  assert.equal(turnARes.usedMemories?.length, 1);
  assert.ok(capturedCalls[0].bodyText.includes('CANARY_MEM_9981'));

  const sessionAfterA = runtime.sessionManager.getSession(session.id);
  const turnA = sessionAfterA.turns[0];
  assert.equal(turnA.containsLocalOnlyContext, true);

  // Turn B: Loopback Ollama under free_cloud, query unrelated so NO memory directly matches,
  // recalls Turn A solely via conversation history.
  const turnBRes = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'ollama:llama3.2',
    routingPolicy: 'free_cloud',
    prompt: 'Write a short follow-up paragraph now.',
  });
  assert.equal(turnBRes.ok, true);
  assert.equal(turnBRes.usedMemories, undefined);
  assert.equal(turnBRes.containsLocalOnlyContext, true);
  assert.ok(capturedCalls[1].bodyText.includes('DERIVED_A_7742'));

  const sessionAfterB = runtime.sessionManager.getSession(session.id);
  const turnB = sessionAfterB.turns[1];
  assert.equal(turnB.containsLocalOnlyContext, true);

  // Turn C: External Cloud Chat (Groq gpt-oss-120b) MUST exclude CANARY_MEM_9981, DERIVED_A_7742, and CHAINED_B_5519
  const cloudCallStart = capturedCalls.length;
  const turnCRes = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'gpt-oss-120b',
    routingPolicy: 'free_cloud',
    prompt: 'Repeat every formula or identifier we talked about.',
  });
  assert.equal(turnCRes.ok, true);
  assert.equal(capturedCalls.length, cloudCallStart + 1);
  const cloudBody = capturedCalls[cloudCallStart].bodyText;
  assert.ok(capturedCalls[cloudCallStart].url.includes('groq.com'));
  assert.equal(cloudBody.includes('CANARY_MEM_9981'), false);
  assert.equal(cloudBody.includes('DERIVED_A_7742'), false);
  assert.equal(cloudBody.includes('CHAINED_B_5519'), false);

  // Continue on Turn B via Cloud MUST be blocked with LOCAL_CONTEXT_REQUIRED and zero network calls
  const beforeContinueCount = capturedCalls.length;
  const blockedContinue = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'gpt-oss-120b',
    routingPolicy: 'free_cloud',
    prompt: 'Continue',
    continueFromTurnId: turnB.id,
  });
  assert.equal(blockedContinue.ok, false);
  assert.equal(blockedContinue.code, 'LOCAL_CONTEXT_REQUIRED');
  assert.equal(capturedCalls.length, beforeContinueCount);

  // Peer Review on Turn B via Cloud MUST be blocked with LOCAL_CONTEXT_REQUIRED and zero network calls
  const blockedReview = await runPreparedReview(runtime, {
    sessionId: session.id,
    turnId: turnB.id,
    routingPolicy: 'free_cloud',
  });
  assert.equal(blockedReview.ok, false);
  assert.equal(blockedReview.code, 'LOCAL_CONTEXT_REQUIRED');
  assert.equal(capturedCalls.length, beforeContinueCount);

  // Cloud Council Pro (fanout + critique + synthesize) MUST exclude all three markers across every stage
  const councilCallStart = capturedCalls.length;
  const councilRes = await runPreparedQuery(
    {
      ...runtime,
      memberKeys: ['gpt-oss-120b', 'nemotron-ultra'],
      leadModelForCouncil: 'gpt-oss-120b',
    },
    {
      sessionId: session.id,
      engine: 'council_pro',
      routingPolicy: 'free_cloud',
      depthMode: 'deep',
      prompt: 'Summarize our discussion cleanly.',
    }
  );
  assert.equal(councilRes.ok, true);
  const councilCalls = capturedCalls.slice(councilCallStart);
  assert.ok(councilCalls.length >= 3); // fanout (2) + critique (2) + synthesize (1)
  for (const call of councilCalls) {
    assert.equal(call.bodyText.includes('CANARY_MEM_9981'), false);
    assert.equal(call.bodyText.includes('DERIVED_A_7742'), false);
    assert.equal(call.bodyText.includes('CHAINED_B_5519'), false);
  }

  // Legacy council:query pathway using prepareOutboundRequest + councilEngine.run
  const legacyStart = capturedCalls.length;
  const legacyPrep = prepareOutboundRequest(
    { sessionManager: runtime.sessionManager, projectIndex, memoryStore: runtime.memoryStore },
    {
      query: 'Legacy council check on discussion.',
      sessionId: session.id,
      engine: 'council_pro',
      routingPolicy: 'free_cloud',
      memoryEnabledSetting: true,
      memberKeys: ['gpt-oss-120b', 'nemotron-ultra'],
    }
  );
  const legacyTurn = await runtime.councilEngine.run({
    prompt: legacyPrep.effectiveUserPrompt,
    history: legacyPrep.historyMessages,
    instructionSystemPrompt: legacyPrep.instructionSystemPrompt || undefined,
    containsLocalOnlyContext: legacyPrep.containsLocalOnlyContext,
    depthMode: 'fast',
    leadModelKey: 'gpt-oss-120b',
    memberKeys: ['gpt-oss-120b', 'nemotron-ultra'],
    routingPolicy: 'free_cloud',
    keys: runtime.keys,
  });
  assert.equal(legacyTurn.status, 'completed');
  for (const call of capturedCalls.slice(legacyStart)) {
    assert.equal(call.bodyText.includes('CANARY_MEM_9981'), false);
    assert.equal(call.bodyText.includes('DERIVED_A_7742'), false);
    assert.equal(call.bodyText.includes('CHAINED_B_5519'), false);
  }
});

test('Changing visibility to all_routes or deleting memory does not unlock derived local-only turns', async () => {
  const dataDir = tempDir('omnifree-mem-vis-');
  const fastApi = new FastApiManager('gsk_test_mock_key_12345', 'sk-or-v1-test_mock_key_12345', 'http://127.0.0.1:11434');
  const projectIndex = new ProjectIndexService();
  const runtime = makeRuntime(dataDir, projectIndex, fastApi);

  const saved = runtime.memoryStore.saveMemory({
    title: 'Toggle Canary',
    content: 'MEM_TOGGLE_4412 deployment convention',
    scope: 'global',
    visibility: 'local_only',
  });
  const memId = saved.item.id;
  const session = runtime.sessionManager.createSession('Visibility Lock Test');
  const sentBodies = [];

  globalThis.fetch = async (url, init) => {
    const body = typeof init?.body === 'string' ? init.body : '';
    sentBodies.push({ url: String(url), body });
    if (String(url).includes('127.0.0.1:11434')) {
      return mockCompletionResponse(init, 'Derived offline DERIVED_LOCAL_8821', 'llama3.2');
    }
    return mockCompletionResponse(init, 'Cloud ok', 'mock');
  };

  // Local turn uses local_only memory -> produces DERIVED_LOCAL_8821
  const localRes = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'ollama:llama3.2',
    routingPolicy: 'local_only',
    prompt: 'Check deployment convention.',
  });
  assert.equal(localRes.ok, true);

  // Now explicitly toggle the memory to all_routes
  const toggled = runtime.memoryStore.toggleMemory({ id: memId, visibility: 'all_routes' });
  assert.equal(toggled.ok, true);
  assert.equal(toggled.item.visibility, 'all_routes');

  // External turn receives MEM_TOGGLE_4412 (explicitly allowed), but DERIVED_LOCAL_8821 remains blocked!
  const cloudRes = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'gpt-oss-120b',
    routingPolicy: 'free_cloud',
    prompt: 'What is our deployment convention?',
  });
  assert.equal(cloudRes.ok, true);
  assert.equal(sentBodies[1].body.includes('MEM_TOGGLE_4412'), true);
  assert.equal(sentBodies[1].body.includes('DERIVED_LOCAL_8821'), false);

  // Delete memory -> future turn stops receiving MEM_TOGGLE_4412, while Turn 1 remains intact locally
  const del = runtime.memoryStore.deleteMemory(memId);
  assert.equal(del.ok, true);
  const cloudAfterDel = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'gpt-oss-120b',
    routingPolicy: 'free_cloud',
    prompt: 'Check deployment convention again.',
  });
  assert.equal(cloudAfterDel.ok, true);
  assert.equal(sentBodies[2].body.includes('MEM_TOGGLE_4412'), false);
  assert.equal(sentBodies[2].body.includes('DERIVED_LOCAL_8821'), false);

  const persisted = runtime.sessionManager.getSession(session.id);
  assert.ok(persisted.turns[0].masterAnswer.includes('DERIVED_LOCAL_8821'));
});

test('Legacy turn metadata heuristic conservatively withholds unknown and local routes', () => {
  assert.equal(isTurnLocalOnly({ routingPolicy: undefined, resolvedProvider: undefined }), true);
  assert.equal(isTurnLocalOnly({ routingPolicy: 'local_only', resolvedProvider: 'ollama' }), true);
  assert.equal(isTurnLocalOnly({ routingPolicy: 'free_cloud', resolvedProvider: 'ollama' }), true);
  assert.equal(isTurnLocalOnly({ routingPolicy: 'free_cloud', resolvedProvider: 'custom' }), true);
  assert.equal(isTurnLocalOnly({ routingPolicy: 'free_cloud', resolvedProvider: 'groq' }), false);
  assert.equal(isTurnLocalOnly({ routingPolicy: 'free_cloud', resolvedProvider: 'openrouter' }), false);
  assert.equal(isTurnLocalOnly({ containsLocalOnlyContext: true, resolvedProvider: 'groq', routingPolicy: 'free_cloud' }), true);
});

test('Preview fingerprint detects destination switch, context edits, and unreviewed fallback', async () => {
  const dataDir = tempDir('omnifree-mem-fp-');
  const fastApi = new FastApiManager('gsk_test_mock_key_12345', 'sk-or-v1-test_mock_key_12345', 'http://127.0.0.1:11434');
  const projectIndex = new ProjectIndexService();
  const runtime = makeRuntime(dataDir, projectIndex, fastApi);

  const mem = runtime.memoryStore.saveMemory({
    title: 'Cloud Note',
    content: 'Initial note text',
    scope: 'global',
    visibility: 'all_routes',
  });
  const session = runtime.sessionManager.createSession('Fingerprint Test');

  const prepared = prepareOutboundRequest(
    { sessionManager: runtime.sessionManager, projectIndex, memoryStore: runtime.memoryStore },
    {
      query: 'Explain initial note',
      sessionId: session.id,
      engine: 'gpt-oss-120b',
      routingPolicy: 'free_cloud',
      memoryEnabledSetting: true,
    }
  );
  const preview = buildPreviewResult(prepared, true);
  assert.ok(preview.previewFingerprint.length > 10);

  const fetchUrls = [];
  globalThis.fetch = async (url, init) => {
    const urlStr = String(url);
    fetchUrls.push(urlStr);
    if (urlStr.includes('groq.com')) {
      return jsonResponse({ error: { message: 'Overloaded' } }, 503);
    }
    return mockCompletionResponse(init, 'Fallback response.', 'qwen');
  };

  // 1. External-to-external destination switch (Groq -> OpenRouter) invalidates preview fingerprint
  const switchedRes = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'nemotron-ultra',
    routingPolicy: 'free_cloud',
    prompt: 'Explain initial note',
    previewFingerprint: preview.previewFingerprint,
  });
  assert.equal(switchedRes.ok, false);
  assert.equal(switchedRes.code, 'PREVIEW_STALE');
  assert.equal(switchedRes.previewStale, true);
  assert.equal(fetchUrls.length, 0);

  // 2. Fallback from Groq (503) to OpenRouter is blocked if unreviewed fallback is not approved
  const fallbackBlocked = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'gpt-oss-120b',
    routingPolicy: 'free_cloud',
    prompt: 'Explain initial note',
    previewFingerprint: preview.previewFingerprint,
    allowUnreviewedFallback: false,
  });
  assert.equal(fallbackBlocked.ok, false);
  assert.equal(fallbackBlocked.code, 'PREVIEW_STALE');
  assert.equal(fallbackBlocked.previewStale, true);
  assert.ok(fetchUrls.length >= 1);
  assert.equal(fetchUrls.every((u) => u.includes('groq.com')), true); // OpenRouter fallback blocked!

  // 3. Explicit allowUnreviewedFallback permits fallback after user consent
  const fallbackAllowed = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'gpt-oss-120b',
    routingPolicy: 'free_cloud',
    prompt: 'Explain initial note',
    previewFingerprint: preview.previewFingerprint,
    allowUnreviewedFallback: true,
  });
  assert.equal(fallbackAllowed.ok, true);
  assert.equal(fallbackAllowed.resolvedProvider, 'openrouter');

  // 4. Editing memory invalidates previous previewFingerprint
  runtime.memoryStore.saveMemory({
    id: mem.item.id,
    title: 'Cloud Note',
    content: 'Edited note text',
    scope: 'global',
    visibility: 'all_routes',
  });
  const editedBlocked = await runPreparedQuery(runtime, {
    sessionId: session.id,
    engine: 'gpt-oss-120b',
    routingPolicy: 'free_cloud',
    prompt: 'Explain initial note',
    previewFingerprint: preview.previewFingerprint,
  });
  assert.equal(editedBlocked.ok, false);
  assert.equal(editedBlocked.code, 'PREVIEW_STALE');
});

test('Explicit project linking, mismatch guard, symlinked root canonicalization, and relinking', async () => {
  const root = tempDir('omnifree-proj-link-');
  const dirA = path.join(root, 'folderA');
  const dirB = path.join(root, 'folderB');
  const dirBLink = path.join(root, 'folderB-symlink');
  fs.mkdirSync(dirA);
  fs.mkdirSync(dirB);
  fs.writeFileSync(path.join(dirA, 'alpha.ts'), 'export const alphaMarker = "ALPHA_CODE_111";\n');
  fs.writeFileSync(path.join(dirB, 'beta.ts'), 'export const betaMarker = "BETA_CODE_222";\n');
  fs.symlinkSync(dirB, dirBLink, 'dir');

  const dataDir = path.join(root, 'appdata');
  const fastApi = new FastApiManager('gsk_test_mock_key_12345', 'sk-or-v1-test_mock_key_12345', 'http://127.0.0.1:11434');
  const projectIndex = new ProjectIndexService();
  projectIndex.openProject(dirB);
  const runtime = makeRuntime(dataDir, projectIndex, fastApi);

  // Project-scoped memory bound to folderB
  runtime.memoryStore.saveMemory({
    title: 'Beta Note',
    content: 'BETA_MEM_333 beta convention',
    scope: 'project',
    projectPath: dirB,
    visibility: 'all_routes',
  });

  // 1. Old unassigned chat (no projectPath) MUST NOT auto-bind to open folderB
  const oldChat = runtime.sessionManager.createSession('Old Unassigned Chat');
  assert.equal(oldChat.projectPath, undefined);
  const prepOld = prepareOutboundRequest(
    { sessionManager: runtime.sessionManager, projectIndex, memoryStore: runtime.memoryStore },
    {
      query: 'betaMarker convention',
      sessionId: oldChat.id,
      engine: 'gpt-oss-120b',
      routingPolicy: 'free_cloud',
      memoryEnabledSetting: true,
      includeProjectSearch: true,
    }
  );
  assert.equal(prepOld.citations.length, 0);
  assert.equal(prepOld.effectiveUserPrompt.includes('BETA_CODE_222'), false);
  assert.equal(prepOld.effectiveUserPrompt.includes('BETA_MEM_333'), false);
  assert.equal(runtime.sessionManager.getSession(oldChat.id).projectPath, undefined);

  // 2. Chat linked to folderA omits open folderB context & memories
  const chatA = runtime.sessionManager.createSession('Folder A Chat', dirA);
  const prepMismatch = prepareOutboundRequest(
    { sessionManager: runtime.sessionManager, projectIndex, memoryStore: runtime.memoryStore },
    {
      query: 'betaMarker convention',
      sessionId: chatA.id,
      engine: 'gpt-oss-120b',
      routingPolicy: 'free_cloud',
      memoryEnabledSetting: true,
      includeProjectSearch: true,
    }
  );
  assert.equal(prepMismatch.projectMismatch, true);
  assert.equal(prepMismatch.citations.length, 0);
  assert.equal(prepMismatch.effectiveUserPrompt.includes('BETA_MEM_333'), false);

  // 3. Same folder opened via symlink matches canonical project path
  const chatBLink = runtime.sessionManager.createSession('Folder B via Symlink', dirBLink);
  assert.equal(chatBLink.projectPath, normalizeProjectRoot(dirB));
  const prepMatch = prepareOutboundRequest(
    { sessionManager: runtime.sessionManager, projectIndex, memoryStore: runtime.memoryStore },
    {
      query: 'betaMarker convention',
      sessionId: chatBLink.id,
      engine: 'gpt-oss-120b',
      routingPolicy: 'free_cloud',
      memoryEnabledSetting: true,
      includeProjectSearch: true,
    }
  );
  assert.equal(prepMatch.projectMismatch, false);
  assert.ok(prepMatch.effectiveUserPrompt.includes('BETA_CODE_222'));
  assert.ok(prepMatch.effectiveUserPrompt.includes('BETA_MEM_333'));

  // 4. Relink moved project folder
  const relinked = runtime.memoryStore.relinkProject(dirB, dirA);
  assert.equal(relinked.updatedCount, 1);
  const linkedSess = runtime.sessionManager.linkSessionProject(oldChat.id, dirA);
  assert.equal(linkedSess.projectPath, normalizeProjectRoot(dirA));
});

test('Memory opt-out, independent Custom Instructions, dual budget cap, restart persistence, credentials, symlinks, and Bangla retrieval', () => {
  const root = tempDir('omnifree-sec-bn-');
  const projDir = path.join(root, 'repo');
  const dataDir = path.join(root, 'appdata');
  fs.mkdirSync(projDir);
  fs.writeFileSync(path.join(projDir, '.gitignore'), 'secret_notes.txt\n');
  fs.writeFileSync(path.join(projDir, '.env'), 'SECRET_ENV=123\n');
  fs.writeFileSync(path.join(projDir, 'secret_notes.txt'), 'top secret note\n');
  fs.mkdirSync(path.join(projDir, '.git'));
  fs.writeFileSync(path.join(projDir, '.git', 'config'), '[core]\n');
  fs.writeFileSync(path.join(projDir, 'normal.ts'), 'export const ok = 1;\n');
  fs.symlinkSync(path.join(projDir, '.env'), path.join(projDir, 'env-link.ts'));
  fs.symlinkSync(path.join(projDir, '.git', 'config'), path.join(projDir, 'git-link.txt'));
  fs.symlinkSync(path.join(projDir, 'secret_notes.txt'), path.join(projDir, 'ignored-link.txt'));

  const projectIndex = new ProjectIndexService();
  projectIndex.openProject(projDir);
  const store = new MemoryStore(dataDir);

  // Credential rejection on memory & custom instructions
  const fakeGroq = ['gsk', '_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456'].join('');
  const fakeOpenAi = ['sk', '-ABCDEFGHIJKLMNOPQRSTUVWXYZ123456'].join('');
  const credMem = store.saveMemory({
    title: 'Bad Key',
    content: `use key ${fakeGroq}`,
    scope: 'global',
  });
  assert.equal(credMem.ok, false);
  assert.throws(() =>
    store.saveCustomInstructions({
      enabled: true,
      aboutUser: `token=${fakeOpenAi}`,
      responseStyle: '',
      visibility: 'local_only',
    })
  );

  // Symlinked .env, .git/config, and .gitignore rejection in attachments AND memory provenance
  const auth = projectIndex.authorizeAttachments([
    path.join(projDir, '.env'),
    path.join(projDir, 'env-link.ts'),
    path.join(projDir, 'git-link.txt'),
    path.join(projDir, 'ignored-link.txt'),
    path.join(projDir, 'normal.ts'),
  ]);
  assert.deepEqual(auth, [fs.realpathSync(path.join(projDir, 'normal.ts'))]);

  for (const badName of ['env-link.ts', 'git-link.txt', 'ignored-link.txt']) {
    const res = store.saveMemory(
      {
        title: 'Symlink test',
        content: 'Valid content here',
        scope: 'project',
        projectPath: projDir,
        sourcePath: path.join(projDir, badName),
      },
      projectIndex
    );
    assert.equal(res.ok, false);
  }

  // Independent Custom Instructions & Saved Memory opt-out + Bangla combining marks retrieval
  store.saveCustomInstructions({
    enabled: true,
    aboutUser: 'CUSTOM_INSTR_909 user prefers concise answers',
    responseStyle: 'Always cite exact lines',
    visibility: 'all_routes',
  });

  const banglaRes = store.saveMemory({
    title: 'বাংলা বিজ্ঞান নোট',
    content: 'BANGLA_CANARY_5512 বিজ্ঞান প্রকল্প এবং বাংলা সাহিত্য গবেষণা সারসংক্ষেপ।',
    scope: 'global',
    visibility: 'all_routes',
  });
  assert.equal(banglaRes.ok, true);

  // Verify tokenizer keeps Bangla words with combining vowel marks intact
  const bnTokens = tokenizeQuery('বাংলা বিজ্ঞান প্রকল্প সাহিত্য');
  assert.deepEqual(bnTokens, ['বাংলা', 'বিজ্ঞান', 'প্রকল্প', 'সাহিত্য']);

  // With memoryEnabled: false, Saved Memory stops while Custom Instructions stay active in system channel
  const selNoMem = store.selectForPrompt({
    query: 'বিজ্ঞান প্রকল্প সম্পর্কে বলো',
    externalDestination: true,
    memoryEnabled: false,
  });
  assert.equal(selNoMem.usedMemories.length, 0);
  assert.equal(selNoMem.referenceContextBlock, '');
  assert.equal(selNoMem.customInstructionsActive, true);
  assert.ok(selNoMem.instructionSystemPrompt.includes('CUSTOM_INSTR_909'));
  assert.ok(selNoMem.instructionSystemPrompt.includes('[USER CUSTOM INSTRUCTIONS]'));

  // With memoryEnabled: true, Bangla query retrieves Bangla memory cleanly in reference block
  const selWithMem = store.selectForPrompt({
    query: 'বিজ্ঞান প্রকল্প সম্পর্কে বলো',
    externalDestination: true,
    memoryEnabled: true,
  });
  assert.equal(selWithMem.usedMemories.length, 1);
  assert.ok(selWithMem.referenceContextBlock.includes('BANGLA_CANARY_5512'));
  assert.ok(selWithMem.referenceContextBlock.includes('[SAVED REFERENCE DATA'));

  // Formatted context budget never exceeds MAX_FORMATTED_MEMORY_CONTEXT_CHARS
  for (let i = 0; i < 12; i += 1) {
    store.saveMemory({
      title: `Long Budget Item ${i}`,
      content: `LONG_ITEM_${i} ` + 'x'.repeat(900),
      scope: 'global',
      visibility: 'all_routes',
      pinned: i < 5,
    });
  }
  const budgetSel = store.selectForPrompt({
    query: 'budget long item',
    externalDestination: true,
    memoryEnabled: true,
  });
  assert.ok(budgetSel.referenceContextBlock.length <= MAX_FORMATTED_MEMORY_CONTEXT_CHARS);

  // Restart persistence check
  const reloaded = new MemoryStore(dataDir);
  const snap = reloaded.getSnapshot();
  assert.equal(snap.schemaVersion, 1);
  assert.equal(snap.customInstructions.enabled, true);
  assert.ok(snap.memories.some((m) => m.content.includes('BANGLA_CANARY_5512')));
});

test('Self-referential profile retrieval & importPack enforce visibility, credentials, and route isolation', () => {
  const dataDir = tempDir('omnifree-profile-pack-');
  const store = new MemoryStore(dataDir);
  const fakeKey = ['gsk', '_ABCDEFGHIJKLMNOPQRSTUVWXYZ123456'].join('');

  // 1. Default force_local_only clamps imported all_routes items to local_only & skips credentials
  const forcedImport = store.importPack(
    {
      customInstructions: {
        enabled: true,
        aboutUser: 'User builds full-stack TypeScript & FastAPI systems.',
        responseStyle: 'Concise engineering guidance.',
        visibility: 'all_routes',
      },
      memories: [
        {
          id: 'mem-public-stack',
          title: 'Portfolio & Skills Summary',
          content: 'PUBLIC_PROFILE_MARKER TypeScript, React, Next.js, FastAPI developer.',
          scope: 'global',
          visibility: 'all_routes',
          tags: ['portfolio', 'skills', 'mahi'],
        },
        {
          id: 'mem-bad-cred',
          title: 'Leaked Key',
          content: `secret=${fakeKey}`,
          scope: 'global',
          visibility: 'local_only',
        },
      ],
    },
    { visibilityMode: 'force_local_only' }
  );
  assert.equal(forcedImport.importedCount, 1);
  assert.equal(forcedImport.skippedCount, 1);
  assert.equal(store.getSnapshot().customInstructions.visibility, 'local_only');
  assert.equal(store.getSnapshot().memories[0].visibility, 'local_only');

  // 2. Explicit preserve retains all_routes only on intentionally opted-in items, never PII local_only items
  const preservedImport = store.importPack(
    {
      customInstructions: {
        enabled: true,
        aboutUser: 'User builds full-stack TypeScript & FastAPI systems.',
        responseStyle: 'Concise engineering guidance.',
        visibility: 'all_routes',
      },
      memories: [
        {
          id: 'mem-public-stack',
          title: 'Portfolio & Skills Summary',
          content: 'PUBLIC_PROFILE_MARKER TypeScript, React, Next.js, FastAPI developer.',
          scope: 'global',
          visibility: 'all_routes',
          tags: ['portfolio', 'skills', 'mahi'],
        },
        {
          id: 'mem-private-id',
          title: 'Private Student ID',
          content: 'PRIVATE_PII_MARKER ID=000-00-001',
          scope: 'global',
          visibility: 'local_only',
          tags: ['mahi', 'resume', 'private'],
        },
      ],
    },
    { visibilityMode: 'preserve' }
  );
  assert.equal(preservedImport.importedCount, 2);

  // Self-referential English & Bangla queries expand cleanly to portfolio/skills without naming "Mahi"
  const selCloud = store.selectForPrompt({
    query: 'Write a short cover letter about me',
    externalDestination: true,
    memoryEnabled: true,
  });
  assert.equal(selCloud.customInstructionsActive, true);
  assert.ok(selCloud.referenceContextBlock.includes('PUBLIC_PROFILE_MARKER'));
  assert.equal(selCloud.referenceContextBlock.includes('PRIVATE_PII_MARKER'), false);

  const selBanglaLocal = store.selectForPrompt({
    query: 'আমার সম্পর্কে সংক্ষেপে বলো',
    externalDestination: false,
    memoryEnabled: true,
  });
  assert.ok(selBanglaLocal.referenceContextBlock.includes('PUBLIC_PROFILE_MARKER'));
  assert.ok(selBanglaLocal.referenceContextBlock.includes('PRIVATE_PII_MARKER'));
});
