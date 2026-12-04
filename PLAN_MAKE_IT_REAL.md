# OmniFree — “Make It Real” Audit & Execution Plan

**Date:** 2026-12-01  
**Repo:** `/mnt/d_drive/Code/NEXT JS/omnifree`  
**Current build:** `release/OmniFree-1.0.0.AppImage`, `release/omnifree_1.0.0_amd64.deb`  
**Goal:** Turn the restored OmniFree shell into a working, honest, cross-platform product: real Groq/OpenRouter queries, real Council synthesis, real session persistence, real (or explicitly deferred) billing, and no misleading UI.

---

## 0. Executive Verdict

The app currently **looks** finished but **cannot reliably answer a single prompt**.

The three model IDs hardcoded in the REST path are retired or unavailable on the free tier:

| Hardcoded model | Where | Status (Dec 2026) |
|---|---|---|
| `qwen-2.5-coder-32b` | `src/main/providers/api-manager.ts:74` | Deprecated by Groq on **2025-04-14** |
| `llama-3.3-70b-versatile` | `src/main/providers/api-manager.ts:98` | Deprecated for free/developer use **2026-08-16**; listed as Enterprise “Contact Sales” |
| `deepseek/deepseek-r1:free` | `src/main/providers/api-manager.ts:49` | Not present in OpenRouter’s current model list; only paid `deepseek/deepseek-r1-0528` remains |

In addition, the “Council” path is **not a Mixture-of-Agents** — it concatenates three independent answers under headings. The UI’s depth switch, lead-model choice, and selected-model list are ignored by `omni:query`. There is no streaming, timeout, retry, cancel, real quorum, or markdown rendering.

**Conclusion:** Phase 1 (core AI path) is the critical path. Everything else (billing polish, autonomy, packaging) is secondary until a real prompt produces a real answer through current, validated models.

---

## 1. Audit — What Works / What Does Not

### 1.1 Verified working

- Electron + Vite + React build succeeds (`npm run build`).
- `npm run typecheck` passes.
- `npm test` passes (133 legacy tests).
- Linux AppImage and `.deb` build and launch.
- App icon and desktop entry now use the OmniFree infinity mark.
- Session JSON persistence (`SessionManager`) works locally.
- Developer Mode bypasses the paywall in the UI and main process.
- Typed preload bridge exists with `contextIsolation`, `sandbox`, no `nodeIntegration`.

### 1.2 P0 — Blocks the product

| # | Finding | Evidence | Impact |
|---|---|---|---|
| P0-1 | Retired Groq/OpenRouter model IDs | `api-manager.ts:49,74,98`; Groq deprecation docs; OpenRouter `/models` | Every live request fails with model-not-found/decommissioned once a key is added |
| P0-2 | No API keys configured in the installed profile | `~/.config/omnifree/workspace/.orchestrator/settings.json` has `groqApiKey.length === 0`, `openrouterApiKey.length === 0` | First-run user sees a generic failure, no onboarding |
| P0-3 | Council response is string concatenation, not synthesis | `main.ts:838-870` builds `## OmniFree Council Resolution` + 3 blocks | No consensus, no error correction, no lead-model synthesis |
| P0-4 | `depthMode`, `leadModel`, `selectedModels` are discarded | `ModernAppLayout.tsx:174` `void selectedModels`; `ModernComposer` sends them but `omniRunQuery` only passes `engine` + `prompt`; `main.ts:804-900` ignores them | Deep Debate / lead model / member selection do nothing |
| P0-5 | Hardcoded quorum and score | `main.ts:865` `quorum = '3/3'`; `ModernAppLayout.tsx` sets 96/95 | Failed members still show 3/3 and 96% consensus |
| P0-6 | No timeout, retry, or abort | `groq-provider.ts`, `openrouter-provider.ts` call `fetch` with no `AbortSignal`; no 429/5xx handling | Requests can hang; rate limits fail instantly; no Stop button |
| P0-7 | No streaming/progress for the REST path | `omni:query` is one blocking IPC call; `onCouncilTurnUpdate` is never emitted from it | UI shows a fake “Phase 1/2/3” spinner while nothing is reported |
| P0-8 | API keys returned to renderer in plaintext | `main.ts:936-943` returns full `appSettings`; keys stored unencrypted in JSON | Any renderer compromise/XSS exposes keys |

### 1.3 P1 — Trust, UX, security

| # | Finding | Evidence | Impact |
|---|---|---|---|
| P1-1 | Stale/misleading copy: “Llama 3.3 70B”, “Qwen 2.5 Coder 32B”, “DeepSeek R1”, “4 AIs”, “ChatGPT/Gemini/DeepSeek/Claude”, “agy -p LIVE” | `ModernComposer.tsx`, `MasterAnswerCard.tsx`, `ModernAppLayout.tsx`, `README.md` | Product claims are false; demo credibility collapses |
| P1-2 | Markdown is not rendered | `MasterAnswerCard.tsx` uses `whiteSpace: 'pre-wrap'` | Raw `###`, tables, and code fences appear as text |
| P1-3 | Error turns render blank | `MasterAnswerCard` renders `turn.masterAnswer`; `turn.error` is never displayed | User cannot see why a query failed |
| P1-4 | No cancel/stop for in-flight query | No abort IPC; `ModernComposer` disables send only | Long requests cannot be stopped |
| P1-5 | Developer Mode is publicly visible and client-togglable | Settings → General toggle; header pill “Developer Unlocked” | Contradicts “privately unlocks”; any user can bypass paywall |
| P1-6 | Billing is fake/local | Hardcoded `buy.stripe.com/test_...`; `verifyLicense` accepts any `COUNCIL-PRO-*` prefix | No real payments; trivially forged licenses |
| P1-7 | No CSP; remote Google Fonts | `index.html` has no CSP; fonts load from `fonts.googleapis.com` | Electron security warning; offline styling breaks |
| P1-8 | Legacy DOM providers and Antigravity bridge still wired | `src/main/providers/*-dom.ts`, `council:query` uses `providerManager` scraping | Contradicts “official REST APIs, no DOM scraping”; dead code risk |
| P1-9 | Default state hardcodes a real client project | `main.ts:122-220` default idea/workspace `D:\code\Python\Dr. Md. Momenul Islam`, fallback packet | Ships someone else’s project data; confusing first run |
| P1-10 | `loadSessions` early return prevents log listener binding | `ModernAppLayout.tsx:70-108` `return () => unbind()` inside `if` | Terminal pane never receives logs when council listener exists |
| P1-11 | Sidebar session title/count does not refresh after first turn | `handleSendPrompt` updates only `activeSession` | List shows “New Discussion” until restart |
| P1-12 | Theme/language settings do nothing | Settings writes values; components hardcode colors/English | Fake settings |
| P1-13 | `window-all-closed` does not quit; single-instance lock only warns | `main.ts:1270-1281`, `main.ts:57-70` | Possible background/zombie process; confusing relaunch |
| P1-14 | Settings/sessions live under workspace, not `userData` | `main.ts:74-90` `resolveWorkspaceRoot()` | Changing workspace can orphan sessions/settings |
| P1-15 | No test covers the REST path, current models, retries, SSE, or synthesis | `tests/` only mocks legacy providers | 133 passing tests give false confidence |

### 1.4 P2 — Autonomy, packaging, operations

| # | Finding | Evidence | Impact |
|---|---|---|---|
| P2-1 | Execution requires `gemini` or `agy` CLI; neither is installed on this Linux box | `cli-resolver.ts`; `app_debug.log` “CLI detected: none” | “Run approved tasks” cannot work |
| P2-2 | CLI invocation is unverified: `-p <prompt> -o text` | `execution/engine.ts` | Flags may not match Gemini CLI/Antigravity CLI |
| P2-3 | Execution runs in the user workspace under user privileges | `execution/engine.ts`, `policy.ts` | No OS sandbox; unsafe for arbitrary model output |
| P2-4 | Terminal pane claims LIVE `agy -p` but only shows log chunks | `ModernAppLayout.tsx:430-520` | Misleading demo surface |
| P2-5 | Windows build not verified in this environment | Only Linux AppImage/deb built | Cross-platform requirement unproven |
| P2-6 | No CI artifact pipeline / signing / auto-update | `.github/workflows/ci.yml` exists but unverified | Manual, unsigned releases |

---

## 2. Target Architecture

```
Renderer (React)
  ChatView ── ModelPicker ── Settings ── Billing
       │            │
       └──── typed IPC (preload/contextBridge) ────┐
                                                   │
Main process                                       │
  QueryService ── CouncilEngine ── ModelRegistry   │
       │              │                │           │
       │              ├── GroqClient ──┘           │
       │              ├── OpenRouterClient         │
       │              └── HttpClient (retry/timeout/abort/SSE)
       │
  SettingsStore (safeStorage, userData)
  SessionStore (atomic JSON, userData)
  BillingService (Stripe backend or explicit dev mode)
  ExecutionService (optional, feature-flagged)
```

### Core contracts

- **ModelRegistry** — one source of truth: key, provider, model ID, role, context, free/pro, capabilities, fallback chain.
- **HttpClient** — `AbortSignal.timeout`, exponential backoff on 429/5xx, `Retry-After`, typed errors.
- **CouncilEngine** — `plan → fan-out → optional blind critique → synthesis → structured result`.
- **Query events** — `query:start`, `query:member-delta`, `query:member-done`, `query:synthesis-delta`, `query:done`, `query:error`, `query:aborted`.
- **Result shape** — `{ answer, synthesizer, members[], quorum, score, usage, latencyMs, errors[] }`.

---

## 3. Model Catalog — Current Reality (Dec 2026)

> Validate at runtime with `GET https://api.groq.com/openai/v1/models` and `GET https://openrouter.ai/api/v1/models`. The table below is the starting point, not a permanent promise.

### Free-first tier (no paid OpenRouter spend)

| Role | Provider | Model ID | Notes |
|---|---|---|---|
| Architect / reasoner | Groq | `openai/gpt-oss-120b` | 131K ctx, ~500 t/s, Groq free-tier rate limits |
| Fast drafter / reviewer | Groq | `openai/gpt-oss-20b` | 131K ctx, ~1000 t/s, cheap/fast |
| Independent auditor | OpenRouter | `nvidia/nemotron-3-ultra-550b-a55b:free` | Free, 1M ctx, reasoning |
| Independent reviewer | OpenRouter | `google/gemma-4-31b-it:free` | Free, 262K ctx |

### Pro tier (paid, for users who subscribe)

| Role | Provider | Model ID | Approx. price / 1M |
|---|---|---|---|
| Coder | OpenRouter | `qwen/qwen3-coder` | $0.30 in / $1.20 out |
| Auditor | OpenRouter | `deepseek/deepseek-r1-0528` | $0.50 in / $2.18 out |
| Fast reasoner | OpenRouter | `deepseek/deepseek-v4-flash` | $0.09 in / $0.18 out |
| Groq premium | Groq | `qwen/qwen3.8-27b` | $0.80 in / $4.00 out (preview) |

**Implications:**
- “100% free forever” must become “free-tier keys supported; Pro unlocks paid models” unless we restrict everything to free endpoints.
- UI labels must be generated from the registry, never hardcoded.
- If a model disappears, the registry fallback chain keeps the Council alive and reports degraded quorum.

---

## 4. Phased Plan

### Phase 0 — Baseline & Safety (0.5 day)

**Steps**
1. Create branch `feat/make-it-real` in the existing git repo.
2. Commit current WIP separately from secrets/user data; do not commit `.orchestrator/settings.json`, sessions, logs, or `release/`.
3. Tag `v1.0.0-baseline`.
4. Record baseline: `npm run typecheck`, `npm test`, `npm run build`, artifact checksums.
5. Copy this plan to `docs/MAKE_IT_REAL_PLAN.md`.

**Acceptance**
- Clean branch exists; baseline commands pass; no user file deleted.
- `git status` shows no secrets.

---

### Phase 1 — Core AI Path (2–3 days) — CRITICAL

**Step 1.1 — Add the model registry**
- New file: `src/shared/models.ts`
- Export `MODEL_CATALOG`, `ENGINES`, `getModel(key)`, `getFallbackChain(key)`, `isFree(key)`.
- Include display names, provider, role, context, pricing, capabilities.
- Add a schema version so future migrations are explicit.

**Step 1.2 — Replace substring routing**
- Rewrite `src/main/providers/api-manager.ts` around explicit keys, not `modelId.includes('r1')`.
- One method: `complete({ modelKey | engine, messages, temperature, maxTokens, signal })`.
- Remove hidden default-to-Llama behavior; unknown key is a typed `MODEL_UNKNOWN` error.

**Step 1.3 — Harden HTTP**
- New file: `src/main/providers/http-client.ts`
- `fetchJson` and `streamSse` with:
  - `AbortSignal.timeout(90_000)` (configurable per role)
  - retry on 408/429/500/502/503/504, max 3, jitter, respect `Retry-After`
  - no retry on 400/401/403/404
  - typed error codes: `AUTH`, `RATE_LIMIT`, `MODEL_UNAVAILABLE`, `TIMEOUT`, `NETWORK`, `BAD_REQUEST`
  - request ID for logs (never log keys or prompt bodies by default)

**Step 1.4 — Add streaming**
- Groq/OpenRouter clients support `stream: true` and parse SSE `data:` chunks.
- Add IPC channel `query:stream` with `queryId`.
- Renderer subscribes via preload `onQueryEvent`.
- Keep a non-streaming fallback for providers/models that do not stream.

**Step 1.5 — Implement the real Council**
- New file: `src/main/consensus/council-engine.ts` (replaces `api-manager.queryCouncil`)
- Phase A: parallel fan-out, per-member role system prompt, per-member timeout.
- Phase B (deep only): anonymized cross-critique; parse ratings; tolerate malformed JSON/text.
- Phase C: synthesis call to lead model with all member outputs, explicit conflict resolution instructions.
- Fallback: if synthesis fails, return the strongest member answer and mark `degraded: true`.
- Compute real `quorum = successes / attempted`, weighted score, per-member usage/latency/errors.
- Emit progress events after each phase.

**Step 1.6 — Wire UI parameters**
- `ModernAppLayout.handleSendPrompt`: stop discarding `selectedModels`; pass `depthMode`, `leadModel`, `selectedModels` to `omniRunQuery`.
- `main.ts omni:query`: pass all parameters into `CouncilEngine`; return structured result.
- Update `IElectronAPI.omniRunQuery` types.

**Step 1.7 — Key validation + model discovery**
- `settings:test-groq` → `GET /models`, return `{ ok, models, missing }`.
- `settings:test-openrouter` → `GET /models`, return same.
- `models:list` → merged registry with availability.
- Settings UI: “Test connection” per provider; show missing/renamed models.

**Step 1.8 — Tests (no live keys)**
- Mock `fetch`/HTTP client.
- Cover: engine routing, 429 retry, timeout abort, SSE parsing, synthesis prompt, partial member failure, all-members-fail, unknown model, missing key.
- Add one live smoke script gated by env (`GROQ_API_KEY`, `OPENROUTER_API_KEY`) that runs a 1-token prompt.

**Acceptance**
- With real keys: each single engine returns text; Council returns a synthesized answer with real contributions and quorum.
- Without keys: actionable “Add key” error, no fake success.
- 429/timeout: retry then clear error; Stop aborts within 1s.
- `npm test` includes new REST tests and passes.

---

### Phase 2 — UI Truth & UX (2 days)

**Steps**
1. Add `react-markdown`, `remark-gfm`, and a code highlighter (`prism-react-renderer` or `shiki`). Sanitize (no raw HTML).
2. Replace `whiteSpace: pre-wrap` with a `MarkdownMessage` component; add copy-code buttons.
3. Add streaming member cards: phase, delta text, latency, token usage, status.
4. Add a Stop button wired to `query:abort`.
5. Add error cards: code, message, retry, “Open Settings → Model APIs”.
6. Generate model picker labels/badges from the registry; disable unavailable models.
7. Show real quorum/consensus; remove hardcoded 3/3 and 96.
8. Fix session list refresh after first turn; show real `turnCount`.
9. Fix the `loadSessions` early-return bug so log/council listeners both bind.
10. Remove or relabel the fake “agy -p LIVE” terminal; show “Execution not configured” until Phase 5.
11. Remove all stale “4 AIs / ChatGPT / Gemini / Claude / Llama 70B / Qwen 2.5 / DeepSeek R1” copy or source it from the registry.
12. Implement theme tokens (or hide the Appearance tab); implement or remove language selection.
13. Fix `handleUpdateSettings` developer-mode double toggle; make state single-source.

**Acceptance**
- No raw markdown; tables/code render correctly.
- Streaming and cancel visibly work.
- Every failure has a human-readable next step.
- No UI text claims a model or capability that is not configured.

---

### Phase 3 — Security & Persistence (1–2 days)

**Steps**
1. Move `settings.json` / `sessions/` to `app.getPath('userData')` (not workspace).
2. Migrate existing files by **copying**, never deleting; keep a one-time backup.
3. Encrypt API keys with Electron `safeStorage`:
   - Linux: libsecret/kwallet; if unavailable, refuse plaintext and show a warning.
   - Store `{ ciphertext, version }`; expose only `hasGroqKey` / `hasOpenRouterKey` to renderer.
4. Remove keys from `settings:get` response; add `settings:set-keys` IPC that accepts keys write-only.
5. Add CSP meta tag; bundle fonts locally; add `session.setPermissionRequestHandler(() => false)`.
6. Atomic writes: write temp file then `rename`; recover from corrupt JSON.
7. Fix single-instance behavior: `app.quit()` if lock not acquired; quit on `window-all-closed` for Win/Linux unless tray mode is enabled.
8. Remove hardcoded Dr. Momenul Islam default workspace/packet and fake provider states.
9. Add log rotation and redact keys/prompts.

**Acceptance**
- `grep -R "gsk_\|sk-or-" ~/.config/omnifree` returns nothing.
- App restart preserves sessions/settings.
- No background process after closing the window.
- CSP present; Electron security warnings gone.

---

### Phase 4 — Billing (1–2 days, decision required)

**Current decision (2026-12-03): Option B — Honest deferral.** Free single models and the free Council are available to everyone with their own Groq/OpenRouter keys. Only paid catalog model IDs are deferred. Private Developer Mode (`Ctrl+Shift+Alt+D` or `OMNIFREE_DEV_MODE=1`) gives the owner full local access to every model. Real Google OAuth, backend, database, Stripe, and sync are deliberately out of scope until a concrete account/billing requirement exists.

**Option A — Real Stripe (deferred)**
1. Deploy a tiny license service (Cloudflare Worker/Vercel):
   - `POST /checkout` → Stripe Checkout session (monthly / credit pack)
   - `POST /portal` → Stripe Customer Portal
   - `POST /webhook` → verify signature; issue signed license JWT (Ed25519) with plan, credits, exp
   - `POST /verify` → validate token
2. App verifies JWT offline with a bundled public key.
3. Store license token in `safeStorage`; refresh status on launch.
4. Replace hardcoded `buy.stripe.com/test_*` URLs with env/config values.
5. Remove client-side `COUNCIL-PRO-*` bypass; keep owner bypass only via `OMNIFREE_DEV_LICENSE` or hidden Developer Mode.

**Option B — Honest deferral (current)**
- Keep a paid-model notice UI, label billing “deferred”, remove fake activation keys and dead Stripe links.
- Do not pretend to charge or authenticate. The Google entry in Settings is explicitly a local demo profile.

**Acceptance (A)**
- Stripe test-mode purchase unlocks Pro; forged token fails; cancel/refund reflected.
- Developer Mode stays private and bypasses billing.

---

### Phase 5 — Real Execution / Autonomy (3–5 days, feature-flagged)

**Decision required:** which agent runtime is actually supported?

**Recommended** — provider-agnostic CLI runner:
1. Support a configurable command template, e.g. `gemini -p {prompt}`, `claude -p {prompt}`, `aider --message {prompt}`, `codex exec {prompt}`.
2. Detect installed runtime + version; show “Not installed” honestly.
3. Create a **git worktree/branch** for each run; never edit the user’s main tree directly.
4. Require explicit approval of a decision packet (hash + diff preview).
5. Run allowlisted verification commands (`npm test`, `npm run typecheck`, `npm run build`, `git status/diff`).
6. Stream logs; cancel kills the process tree; timeout; evidence JSON + report.
7. Never auto-push, auto-merge, or delete files.

**If no runtime is available:** disable “Run approved tasks”, keep chat/council fully working, and remove autonomous-execution claims from the UI/README.

**Acceptance**
- Dry-run on a sample repo; no writes before approval; cancel works; evidence report saved.
- Windows and Linux both tested.

---

### Phase 6 — Packaging, CI, Cross-Platform (1–2 days)

**Steps**
1. Fix `package.json` build config:
   - Linux: AppImage + deb, `category`, `desktopName`, `StartupWMClass`
   - Windows: NSIS + portable, proper `.ico`
   - `asar: true`, `extraResources` icon
2. GitHub Actions matrix (`ubuntu-latest`, `windows-latest`):
   - `npm ci`
   - `npm run typecheck`
   - `npm test`
   - `npm run build`
   - `npx electron-builder --linux` / `--win`
   - upload artifacts
3. Code signing (Windows Authenticode; optional Linux).
4. Optional `electron-updater` with a release feed.
5. Smoke test on clean Zorin + Windows VM: install, launch, key setup, query, restart, uninstall.

**Acceptance**
- CI produces downloadable AppImage, deb, and NSIS artifacts.
- App launches and answers on a clean machine.

---

### Phase 7 — QA & Definition of Done (1–2 days)

**Test matrix**
- No key / bad key / valid key
- 429 rate limit / 500 / timeout / offline
- Long prompt / 1MB response / cancel mid-stream
- Partial Council failure / all fail / synthesis failure / model renamed
- 100 sessions / restart / corrupt JSON
- Windows + Linux; 1024×700 minimum window
- Keyboard-only navigation, contrast, focus rings

**Definition of Done**
1. A new user can install, add keys, and get a real answer without developer help.
2. Council performs a real synthesis with honest quorum, latency, and errors.
3. No dead model IDs; registry validation catches future removals.
4. Keys are encrypted and never returned to the renderer.
5. No fake billing or fake execution claims.
6. `npm run typecheck`, `npm test`, and packaged smoke tests pass on Windows and Linux.
7. README/docs match reality.

---

## 5. Effort & Sequencing

| Phase | Effort | Depends on |
|---|---|---|
| 0 Baseline | 0.5 day | — |
| 1 Core AI | 2–3 days | 0 |
| 2 UI truth | 2 days | 1 |
| 3 Security/persistence | 1–2 days | 1 |
| 4 Billing | 1–2 days | 1, decision |
| 5 Execution | 3–5 days | 4, runtime decision |
| 6 Packaging/CI | 1–2 days | 1–3 |
| 7 QA | 1–2 days | all |

**Critical path:** 0 → 1 → 2 → 3 → 6 → 7 (~8–11 focused days). Billing and execution can run in parallel or be deferred.

---

## 6. Immediate Next Actions (first 10)

1. `git switch -c feat/make-it-real`
2. Add `src/shared/models.ts` with the catalog above.
3. Add `src/main/providers/http-client.ts` with timeout/retry/abort.
4. Rewrite `src/main/providers/api-manager.ts` to use the registry.
5. Add `src/main/consensus/council-engine.ts` with fan-out → critique → synthesis.
6. Wire `depthMode` / `leadModel` / `selectedModels` through `omni:query`.
7. Add streaming IPC + preload listener.
8. Add Settings “Test connection” + model availability.
9. Add `react-markdown` rendering + error/retry/stop UI.
10. Run typecheck, new tests, build, and a live smoke with keys.

**Verification commands**
```bash
cd "/mnt/d_drive/Code/NEXT JS/omnifree"
npm run typecheck
npm test
npm run build
npm run dist:linux
# live smoke (requires keys)
GROQ_API_KEY=... OPENROUTER_API_KEY=... node scripts/live-rest-smoke.mjs
```

---

## 7. Risks & Mitigations

| Risk | Mitigation |
|---|---|
| Free models disappear or change IDs | Runtime `/models` validation + fallback chain + clear “model unavailable” UI |
| Free-tier rate limits | Retry with jitter, per-member concurrency cap, show quota errors |
| Council cost/latency spikes | Per-role max tokens, timeouts, Deep mode opt-in, abort |
| Stripe backend scope creep | Ship chat first; billing can be honest-deferred |
| Execution unsafe | Git worktree, approval hash, allowlist, no auto-push, feature flag |
| Cross-platform breakage | CI matrix + clean VM smoke tests |
| User data loss | Copy/migrate, never delete; backups; explicit approval for destructive actions |

---

## 8. Decisions Needed Before Phase 4/5

1. **Model strategy:** free-only, hybrid (free default + Pro paid), or paid-first?
2. **Billing:** real Stripe backend now, or honest “coming soon” deferral?
3. **Execution runtime:** Gemini CLI, Claude Code, Aider, Codex, or none (chat-only)?
4. **Legacy code:** archive DOM/Antigravity providers (recommended) or keep behind a flag?
5. **Developer Mode unlock:** hidden gesture, secret code, or env var? (Must not be publicly visible.)
