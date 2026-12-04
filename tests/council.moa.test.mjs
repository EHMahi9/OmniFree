import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { SessionManager } from '../dist-electron/main/sessions/session-manager.js';
import { CouncilMoAOrchestrator } from '../dist-electron/main/consensus/council-moa.js';
import { AntigravityBridge } from '../dist-electron/main/bridge/antigravity-bridge.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Helper for temporary directory
function createTempWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-test-'));
  return dir;
}

// Mock ProviderSessionManager
class MockProviderSessionManager {
  constructor(responses = {}) {
    this.responses = responses;
    this.broadcastCalls = [];
    this.sendCalls = [];
  }

  async broadcastPrompt(prompt, targets) {
    this.broadcastCalls.push({ prompt, targets });
    const result = {};
    for (const id of targets) {
      if (this.responses[id]) {
        result[id] = this.responses[id];
      } else {
        result[id] = {
          ok: true,
          response: `Mock response from ${id} for prompt: "${prompt.slice(0, 30)}..."`,
          latencyMs: 120,
        };
      }
    }
    return result;
  }

  async sendPrompt(id, prompt) {
    this.sendCalls.push({ id, prompt });
    if (this.responses[`${id}:synth`]) {
      return this.responses[`${id}:synth`];
    }
    return {
      ok: true,
      response: `## Master Synthesized Consensus\nSynthesized by ${id} based on council deliberation.\n- Key finding 1\n- Key finding 2\n\nCouncil Agreement Note: Unanimously approved.`,
      latencyMs: 250,
    };
  }
}

// ----------------------------------------------------------------------------
// Test Group 1: Universal Session Manager Persistence
// ----------------------------------------------------------------------------

test('Universal Session Manager: creates directory, generates session, and persists JSON', () => {
  const ws = createTempWorkspace();
  try {
    const sm = new SessionManager(ws);
    const session = sm.createSession('Optimization Strategy');

    assert.ok(session.id.startsWith('session-'));
    assert.equal(session.title, 'Optimization Strategy');
    assert.deepEqual(session.turns, []);

    const loaded = sm.getSession(session.id);
    assert.ok(loaded);
    assert.equal(loaded.id, session.id);
    assert.equal(loaded.title, 'Optimization Strategy');
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test('Universal Session Manager: appends turns, auto-titles untitled session, and lists sorted', () => {
  const ws = createTempWorkspace();
  try {
    const sm = new SessionManager(ws);
    const session = sm.createSession('New Discussion');

    const turn1 = {
      id: 'turn-1',
      timestamp: new Date().toISOString(),
      userPrompt: 'How do we design a zero-swap 512MB memory boundary?',
      depthMode: 'fast',
      leadModel: 'chatgpt',
      masterAnswer: 'Use sparse vectors and memory pooling.',
      consensusScore: 98,
      quorum: '4/4',
      contributions: [],
      status: 'completed',
    };

    const updated = sm.appendTurn(session.id, turn1);
    assert.ok(updated);
    assert.equal(updated.turns.length, 1);
    // Auto-titled from the user prompt
    assert.ok(updated.title.startsWith('How do we design'));

    const list = sm.listSessions();
    assert.equal(list.length, 1);
    assert.equal(list[0].id, session.id);
    assert.equal(list[0].turnCount, 1);

    // Delete session
    sm.deleteSession(session.id);
    assert.equal(sm.listSessions().length, 0);
    assert.equal(sm.getSession(session.id), null);
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

// ----------------------------------------------------------------------------
// Test Group 2: Council-MoA Fast-Cast Execution
// ----------------------------------------------------------------------------

test('Council-MoA: Fast-Cast parallel fan-out and master synthesis', async () => {
  const orchestrator = new CouncilMoAOrchestrator();
  const mockManager = new MockProviderSessionManager({
    chatgpt: { ok: true, response: 'ChatGPT proposed architectural modularity.', latencyMs: 150 },
    gemini: { ok: true, response: 'Gemini validated web feasibility and browser constraints.', latencyMs: 140 },
    deepseek: { ok: true, response: 'DeepSeek provided rigorous code specifications.', latencyMs: 180 },
    claude: { ok: true, response: 'Claude audited boundary constraints.', latencyMs: 200 },
  });

  const progressUpdates = [];
  const turn = await orchestrator.execute({
    prompt: 'Implement cross-model peer consensus',
    depthMode: 'fast',
    leadModel: 'chatgpt',
    selectedModels: ['chatgpt', 'gemini', 'deepseek', 'claude'],
    providerManager: mockManager,
    onProgress: (p) => progressUpdates.push(p.status),
  });

  assert.equal(turn.status, 'completed');
  assert.equal(turn.quorum, '4/4');
  assert.equal(turn.contributions.length, 4);
  assert.ok(turn.masterAnswer.includes('Master Synthesized Consensus'));
  assert.ok(turn.consensusScore >= 95);

  // Fast mode does not run critique broadcast (only initial fan-out)
  assert.equal(mockManager.broadcastCalls.length, 1);
  // Master synthesis was requested from lead model (chatgpt)
  assert.equal(mockManager.sendCalls.length, 1);
  assert.equal(mockManager.sendCalls[0].id, 'chatgpt');
  assert.ok(mockManager.sendCalls[0].prompt.includes('You are the Lead Synthesizer'));
});

// ----------------------------------------------------------------------------
// Test Group 3: Council-MoA Deep-Debate Blind Cross-Critique
// ----------------------------------------------------------------------------

test('Council-MoA: Deep-Debate anonymized blind cross-critique', async () => {
  const orchestrator = new CouncilMoAOrchestrator();
  const mockManager = new MockProviderSessionManager({
    chatgpt: { ok: true, response: 'Proposal Alpha implementation details.', latencyMs: 100 },
    gemini: { ok: true, response: 'Proposal Beta implementation details.', latencyMs: 110 },
  });

  const turn = await orchestrator.execute({
    prompt: 'Evaluate memory footprint under 512MB',
    depthMode: 'deep',
    leadModel: 'gemini',
    selectedModels: ['chatgpt', 'gemini'],
    providerManager: mockManager,
  });

  assert.equal(turn.status, 'completed');
  assert.equal(turn.quorum, '2/2');
  assert.equal(turn.consensusScore, 98);

  // Deep mode makes 2 broadcast calls: 1 initial fanout + 1 blind critique
  assert.equal(mockManager.broadcastCalls.length, 2);
  const critiqueCall = mockManager.broadcastCalls[1];
  assert.ok(critiqueCall.prompt.includes('Below are 2 anonymous candidate proposals:'));
  assert.ok(critiqueCall.prompt.includes('Proposal Alpha'));
  assert.ok(critiqueCall.prompt.includes('Proposal Beta'));
});

// ----------------------------------------------------------------------------
// Test Group 4: Graceful Fallbacks & Fault Tolerance
// ----------------------------------------------------------------------------

test('Council-MoA: Fallback to best proposal when lead synthesizer fails', async () => {
  const orchestrator = new CouncilMoAOrchestrator();
  const mockManager = new MockProviderSessionManager({
    chatgpt: { ok: true, response: 'Short answer.', latencyMs: 80 },
    gemini: { ok: true, response: 'Very thorough, robust proposal with comprehensive step-by-step reasoning.', latencyMs: 120 },
    'chatgpt:synth': { ok: false, error: 'Rate limit on synthesizer' },
    'gemini:synth': { ok: false, error: 'Rate limit on fallback synthesizer' },
  });

  const turn = await orchestrator.execute({
    prompt: 'Solve complex architectural dilemma',
    depthMode: 'fast',
    leadModel: 'chatgpt',
    selectedModels: ['chatgpt', 'gemini'],
    providerManager: mockManager,
  });

  assert.equal(turn.status, 'completed');
  // Falls back to the highest-quality (longest) response from Phase 1 without crashing
  assert.ok(turn.masterAnswer.includes('Synthesized Council Answer'));
  assert.ok(turn.masterAnswer.includes('Very thorough, robust proposal'));
});

test('Council-MoA: Clean error state when all providers fail', async () => {
  const orchestrator = new CouncilMoAOrchestrator();
  const mockManager = new MockProviderSessionManager({
    chatgpt: { ok: false, error: 'Cloudflare Turnstile challenge active' },
    gemini: { ok: false, error: 'Network socket closed' },
  });

  const turn = await orchestrator.execute({
    prompt: 'Any query',
    depthMode: 'fast',
    selectedModels: ['chatgpt', 'gemini'],
    providerManager: mockManager,
  });

  assert.equal(turn.status, 'error');
  assert.equal(turn.quorum, '0/2');
  assert.ok(turn.masterAnswer.includes('Please check your provider login sessions'));
});

// ----------------------------------------------------------------------------
// Test Group 5: Antigravity Bridge Publication & Inspection
// ----------------------------------------------------------------------------

test('Antigravity Bridge: Publishes commands and dispatches events cleanly', () => {
  const ws = createTempWorkspace();
  const bridge = new AntigravityBridge(ws);
  try {
    let receivedEvent = null;

    bridge.on('command:published', (cmd) => {
      receivedEvent = cmd;
    });

    bridge.sendAntigravityCommand('analyze_architecture');

    assert.ok(receivedEvent);
    assert.equal(receivedEvent.command, 'analyze_architecture');
    assert.ok(receivedEvent.id.startsWith('cmd-'));

    const latest = bridge.getLatestAntigravityCommand();
    assert.ok(latest);
    assert.equal(latest.command, 'analyze_architecture');
    assert.equal(latest.source, 'electron_cockpit');
  } finally {
    bridge.close();
    fs.rmSync(ws, { recursive: true, force: true });
  }
});
