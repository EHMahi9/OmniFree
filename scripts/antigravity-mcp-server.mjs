#!/usr/bin/env node
/**
 * Model Context Protocol (MCP) Stdio Server for Multi-AI Orchestrator ↔ Google Antigravity
 * Protocol: JSON-RPC 2.0 over stdio
 */
import fs from 'fs';
import path from 'path';
import readline from 'readline';

const WORKSPACE = process.env.ORCHESTRATOR_WORKSPACE || path.resolve(process.cwd());
const BRIDGE_DIR = path.join(WORKSPACE, '.orchestrator', 'bridge');

function ensureBridge() {
  if (!fs.existsSync(BRIDGE_DIR)) {
    fs.mkdirSync(BRIDGE_DIR, { recursive: true });
  }
}

function readJsonFile(filename) {
  const filepath = path.join(BRIDGE_DIR, filename);
  if (fs.existsSync(filepath)) {
    try {
      return JSON.parse(fs.readFileSync(filepath, 'utf-8'));
    } catch {
      return null;
    }
  }
  return null;
}

function writeJsonAtomic(filepath, data) {
  const dir = path.dirname(filepath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filepath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmpPath, filepath);
}

function writeJsonFile(filename, data) {
  ensureBridge();
  writeJsonAtomic(path.join(BRIDGE_DIR, filename), data);
}

function isLegacyDomBridgeEnabled() {
  if (process.env.OMNIFREE_ENABLE_LEGACY_DOM === '1') return true;
  if (process.env.OMNIFREE_ENABLE_LEGACY_DOM === '0') return false;
  const status = readJsonFile('status.json');
  return Boolean(status && status.legacyDomEnabled === true);
}

function getAdvertisedTools() {
  return isLegacyDomBridgeEnabled()
    ? TOOLS
    : TOOLS.filter((tool) => tool.name !== 'orchestrator_ask_provider');
}

const TOOLS = [
  {
    name: 'orchestrator_get_status',
    description: 'Check current Multi-AI Orchestrator status and determine whether an approved task or correction is ready for execution.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'orchestrator_claim_task',
    description: 'Claim the active approved Decision Packet or Correction Proposal formulated by ChatGPT and the Multi-AI council.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'orchestrator_submit_evidence',
    description: 'Submit execution evidence (tests, changed files, git diff, logs) to the Orchestrator for ChatGPT and peer review.',
    inputSchema: {
      type: 'object',
      properties: {
        success: { type: 'boolean', description: 'Whether local execution and verification tests succeeded' },
        exitCode: { type: 'number', description: 'Exit code of the test command' },
        testOutput: { type: 'string', description: 'Terminal stdout/stderr from test suite' },
        changedFiles: { type: 'array', items: { type: 'string' }, description: 'List of files modified or created' },
        diffStat: { type: 'string', description: 'git diff --stat summary' },
        stdoutTail: { type: 'string', description: 'Standard output tail' },
        stderrTail: { type: 'string', description: 'Standard error tail' },
      },
      required: ['success', 'exitCode'],
    },
  },
  {
    name: 'orchestrator_get_review',
    description: 'Retrieve the latest review verdict, findings, and feedback from ChatGPT, Gemini, DeepSeek, and Claude.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'orchestrator_ask_provider',
    description: 'Send a prompt directly to ChatGPT, Gemini, DeepSeek, or Claude via their live desktop browser session and return their real-time answer.',
    inputSchema: {
      type: 'object',
      properties: {
        providerId: {
          type: 'string',
          enum: ['chatgpt', 'gemini', 'deepseek', 'claude'],
          description: 'Which AI model to prompt',
        },
        prompt: {
          type: 'string',
          description: 'The exact question or prompt text',
        },
        timeoutSeconds: {
          type: 'number',
          description: 'Maximum time to wait for response (default 120s)',
        },
      },
      required: ['providerId', 'prompt'],
    },
  },
];

async function handleToolCall(name, args) {
  ensureBridge();

  if (name === 'orchestrator_get_status') {
    const status = readJsonFile('status.json') || {
      bridgeVersion: '1.0',
      stage: 'idle',
      hasPendingTask: fs.existsSync(path.join(BRIDGE_DIR, 'pending_task.json')),
      hasCorrectionProposal: fs.existsSync(path.join(BRIDGE_DIR, 'correction_proposal.json')),
      hasReviewVerdict: fs.existsSync(path.join(BRIDGE_DIR, 'review_verdict.json')),
      lastUpdated: new Date().toISOString(),
    };
    return {
      content: [{ type: 'text', text: JSON.stringify(status, null, 2) }],
    };
  }

  if (name === 'orchestrator_claim_task') {
    const correction = readJsonFile('correction_proposal.json');
    if (correction) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              type: 'CORRECTION_PROPOSAL',
              iteration: correction.iteration,
              instructions: correction.revisedTasks,
              rationale: correction.rationale,
              originalPacket: correction.originalPacket,
            }, null, 2),
          },
        ],
      };
    }

    const task = readJsonFile('pending_task.json');
    if (task) {
      return {
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              type: 'INITIAL_TASK',
              title: task.title,
              summary: task.summary,
              decisions: task.decisions,
              tasks: task.tasks,
              approvalSignature: task.approvalSignature,
            }, null, 2),
          },
        ],
      };
    }

    return {
      content: [{ type: 'text', text: JSON.stringify({ error: 'No approved task currently waiting in the orchestrator queue.' }) }],
    };
  }

  if (name === 'orchestrator_submit_evidence') {
    const evidence = {
      success: Boolean(args.success),
      exitCode: Number(args.exitCode ?? 0),
      testOutput: args.testOutput || '',
      changedFiles: Array.isArray(args.changedFiles) ? args.changedFiles : [],
      diffStat: args.diffStat || '',
      stdoutTail: args.stdoutTail || '',
      stderrTail: args.stderrTail || '',
      durationMs: Number(args.durationMs || 5000),
      submittedAt: new Date().toISOString(),
      submittedBy: 'Google-Antigravity-Agent',
    };

    writeJsonFile('evidence.json', evidence);

    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({
            status: 'EVIDENCE_SUBMITTED',
            message: 'Execution evidence successfully recorded. Multi-AI review cycle initiated.',
            evidenceSummary: {
              success: evidence.success,
              exitCode: evidence.exitCode,
              changedFilesCount: evidence.changedFiles.length,
            },
          }, null, 2),
        },
      ],
    };
  }

  if (name === 'orchestrator_get_review') {
    const review = readJsonFile('review_verdict.json');
    if (review) {
      return {
        content: [{ type: 'text', text: JSON.stringify(review, null, 2) }],
      };
    }
    return {
      content: [{ type: 'text', text: JSON.stringify({ status: 'AWAITING_REVIEW', message: 'Review from ChatGPT and peer models is currently in progress.' }) }],
    };
  }

  if (name === 'orchestrator_ask_provider') {
    if (!isLegacyDomBridgeEnabled()) {
      return {
        content: [{
          type: 'text',
          text: JSON.stringify({
            ok: false,
            disabled: true,
            error: 'Legacy DOM bridge is disabled. Start OmniFree with OMNIFREE_ENABLE_LEGACY_DOM=1 to enable orchestrator_ask_provider.',
          }, null, 2),
        }],
      };
    }

    const reqId = `req-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
    const timeoutMs = (args.timeoutSeconds || 120) * 1000;
    const requestsDir = path.join(BRIDGE_DIR, 'requests');
    const responsesDir = path.join(BRIDGE_DIR, 'responses');
    const reqPath = path.join(requestsDir, `${reqId}.json`);
    const perReqRespPath = path.join(responsesDir, `${reqId}.json`);
    const legacyRespPath = path.join(BRIDGE_DIR, 'prompt_response.json');

    const reqData = {
      id: reqId,
      providerId: args.providerId || 'chatgpt',
      prompt: args.prompt,
      timestamp: new Date().toISOString(),
    };
    writeJsonAtomic(reqPath, reqData);

    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      for (const candidate of [perReqRespPath, legacyRespPath]) {
        if (fs.existsSync(candidate)) {
          try {
            const resp = JSON.parse(fs.readFileSync(candidate, 'utf-8'));
            if (resp && resp.id === reqId) {
              try { if (fs.existsSync(perReqRespPath)) fs.unlinkSync(perReqRespPath); } catch {}
              return {
                content: [{ type: 'text', text: JSON.stringify(resp, null, 2) }],
              };
            }
          } catch {}
        }
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    try { if (fs.existsSync(reqPath)) fs.unlinkSync(reqPath); } catch {}
    return {
      content: [{ type: 'text', text: JSON.stringify({ ok: false, error: `Timed out waiting for ${args.providerId} response after ${args.timeoutSeconds || 120} seconds.` }, null, 2) }],
    };
  }

  throw new Error(`Unknown tool: ${name}`);
}

async function processRpcMessage(msg) {
  if (!msg || typeof msg !== 'object') return;

  const { id, method, params } = msg;

  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        protocolVersion: '2024-11-05',
        capabilities: {
          tools: {},
        },
        serverInfo: {
          name: 'multi-ai-orchestrator-bridge',
          version: '1.0.0',
        },
      },
    };
  }

  if (method === 'notifications/initialized') {
    return null; // No response needed for notification
  }

  if (method === 'tools/list') {
    return {
      jsonrpc: '2.0',
      id,
      result: {
        tools: getAdvertisedTools(),
      },
    };
  }

  if (method === 'tools/call') {
    try {
      const toolResult = await handleToolCall(params?.name, params?.arguments || {});
      return {
        jsonrpc: '2.0',
        id,
        result: toolResult,
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        error: {
          code: -32603,
          message: err.message,
        },
      };
    }
  }

  if (id !== undefined) {
    return {
      jsonrpc: '2.0',
      id,
      error: {
        code: -32601,
        message: `Method not found: ${method}`,
      },
    };
  }

  return null;
}

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false,
});

rl.on('line', async (line) => {
  if (!line || !line.trim()) return;
  try {
    const req = JSON.parse(line.trim());
    const res = await processRpcMessage(req);
    if (res) {
      process.stdout.write(JSON.stringify(res) + '\n');
    }
  } catch (err) {
    // Ignore invalid JSON lines
  }
});
