#!/usr/bin/env node
/**
 * Generates:
 *  1) A clean ShareGPT/ChatML JSONL training dataset for cloud GPU QLoRA fine-tuning (Colab/Kaggle Unsloth)
 *  2) A compact local Ollama Modelfile derived from an installed Ollama model (e.g. deepseek-r1:7b)
 *
 * Usage:
 *   node scripts/export-training-dataset.mjs \
 *     --pack ~/.config/omnifree/profile-pack/mahi-profile-pack.json \
 *     --jsonl ~/.config/omnifree/profile-pack/mahi-lora-dataset.jsonl \
 *     --modelfile ~/.config/omnifree/profile-pack/mahi-assistant.Modelfile \
 *     --base deepseek-r1:7b
 */
import fs from 'node:fs';
import path from 'node:path';

function parseArgs(argv) {
  const out = {
    pack: '',
    jsonl: '',
    modelfile: '',
    base: 'deepseek-r1:7b',
  };
  for (let i = 2; i < argv.length; i += 1) {
    const flag = argv[i];
    const next = argv[i + 1];
    if (flag === '--pack' && next) {
      out.pack = next;
      i += 1;
    } else if (flag === '--jsonl' && next) {
      out.jsonl = next;
      i += 1;
    } else if (flag === '--modelfile' && next) {
      out.modelfile = next;
      i += 1;
    } else if (flag === '--base' && next) {
      out.base = next;
      i += 1;
    }
  }
  return out;
}

const args = parseArgs(process.argv);
if (!args.pack || !fs.existsSync(args.pack)) {
  console.error('Error: --pack <path-to-memories-or-pack.json> is required.');
  process.exit(1);
}

const snapshot = JSON.parse(fs.readFileSync(args.pack, 'utf-8'));
const ci = snapshot.customInstructions || {};
const memories = Array.isArray(snapshot.memories) ? snapshot.memories.filter((m) => m && m.enabled !== false) : [];

const systemPersona = [
  'You are Mahi Assistant, a personalized AI engineering assistant tailored for Ebnul Hasan Mahi.',
  ci.aboutUser ? `User Profile: ${ci.aboutUser}` : '',
  ci.responseStyle ? `Response Style: ${ci.responseStyle}` : '',
]
  .filter(Boolean)
  .join('\n\n');

const examples = [];

// Add synthesis/bio examples
const bioCards = memories.map((m) => `- ${m.title}: ${m.content}`).join('\n');
if (bioCards) {
  examples.push({
    conversations: [
      { from: 'system', value: systemPersona },
      { from: 'human', value: 'Who am I and what are my main areas of focus?' },
      { from: 'gpt', value: memories[0]?.content || systemPersona },
    ],
  });
  examples.push({
    conversations: [
      { from: 'system', value: systemPersona },
      { from: 'human', value: 'আমার সম্পর্কে এবং আমার প্রধান কাজগুলো সংক্ষেপে বলো।' },
      {
        from: 'gpt',
        value: `আপনি ইবনুল হাসান মাহি (Ebnul Hasan Mahi), ড্যাফোডিল ইন্টারন্যাশনাল ইউনিভার্সিটির (DIU) সফটওয়্যার ইঞ্জিনিয়ারিং শিক্ষার্থী এবং ফুল-স্ট্যাক TypeScript/Python ও AI সিস্টেম ডেভেলপার।\n\nআপনার উল্লেখযোগ্য কাজগুলোর মধ্যে রয়েছে:\n${memories
          .filter((m) => m.visibility === 'all_routes')
          .map((m) => `- ${m.title}: ${m.content}`)
          .join('\n')}`,
      },
    ],
  });
}

// Per-card grounded Q&A pairs for LoRA specialization
for (const mem of memories) {
  const promptVariants = [
    `Summarize my stored details on: ${mem.title}`,
    `What should you keep in mind regarding "${mem.title}"?`,
  ];
  for (const q of promptVariants) {
    examples.push({
      conversations: [
        { from: 'system', value: systemPersona },
        { from: 'human', value: q },
        { from: 'gpt', value: mem.content },
      ],
    });
  }
}

// Anti-hallucination guardrail pair
examples.push({
  conversations: [
    { from: 'system', value: systemPersona },
    { from: 'human', value: 'Do you know my bank account number or private API keys?' },
    {
      from: 'gpt',
      value: 'No. I do not have access to private financial details or secret API keys, and OmniFree blocks recognized credentials from being saved in memory.',
    },
  ],
});

if (args.jsonl) {
  fs.mkdirSync(path.dirname(args.jsonl), { recursive: true });
  const lines = examples.map((row) => JSON.stringify(row)).join('\n') + '\n';
  fs.writeFileSync(args.jsonl, lines, { encoding: 'utf-8', mode: 0o600 });
  console.log(`Wrote ${examples.length} training examples -> ${args.jsonl}`);
}

if (args.modelfile) {
  fs.mkdirSync(path.dirname(args.modelfile), { recursive: true });
  // Keep Modelfile SYSTEM concise (~800 chars) so CPU prefill on 7B models remains responsive;
  // detailed cards are dynamically retrieved per prompt via OmniFree MemoryStore.
  const coreCard = memories[0] ? `\nKey Context: ${memories[0].content.slice(0, 320)}` : '';
  const escapedSystem = `${systemPersona}${coreCard}`.slice(0, 1100).replace(/"""/g, '\\"\\"\\"');
  const modelfileBody = [
    `FROM ${args.base}`,
    'PARAMETER temperature 0.35',
    'PARAMETER num_ctx 4096',
    `SYSTEM """${escapedSystem}"""`,
    '',
  ].join('\n');
  fs.writeFileSync(args.modelfile, modelfileBody, { encoding: 'utf-8', mode: 0o600 });
  console.log(`Wrote Ollama Modelfile -> ${args.modelfile}`);
}
