import process from 'node:process';
import { FastApiManager } from '../dist-electron/main/providers/api-manager.js';
import { CouncilEngine } from '../dist-electron/main/consensus/council-engine.js';

const groqKey = (process.env.GROQ_API_KEY || '').trim();
const openrouterKey = (process.env.OPENROUTER_API_KEY || '').trim();

if (!groqKey && !openrouterKey) {
  console.error('Live smoke skipped: set GROQ_API_KEY and/or OPENROUTER_API_KEY.');
  process.exit(1);
}

const api = new FastApiManager(groqKey, openrouterKey);
const requestedModel = process.env.OMNIFREE_SMOKE_MODEL || (groqKey ? 'gpt-oss-20b' : 'nemotron-ultra');

const single = await api.queryModel({
  modelKey: requestedModel,
  prompt: 'Reply with exactly: OK',
  maxTokens: 24,
  temperature: 0,
  groqKey,
  openrouterKey,
});

if (!single.ok) {
  console.error(`Single-model smoke failed: ${single.code || 'UNKNOWN'} — ${single.error}`);
  process.exit(1);
}

console.log(`Single model OK: ${single.modelKey} (${single.latencyMs} ms) -> ${JSON.stringify(single.content.trim())}`);

if (groqKey && openrouterKey) {
  const engine = new CouncilEngine(api);
  const turn = await engine.run({
    prompt: 'Reply with one short sentence confirming the Council works.',
    depthMode: 'fast',
    keys: { groqKey, openrouterKey },
  });

  if (turn.status !== 'completed') {
    console.error(`Council smoke failed: ${turn.error || 'unknown error'}`);
    process.exit(1);
  }

  console.log(`Council OK: ${turn.quorum}, score ${turn.consensusScore}, ${turn.contributions.length} contributions`);
  console.log(`Council answer: ${turn.masterAnswer.slice(0, 240)}`);
}
