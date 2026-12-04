# OmniFree — Project Master Dossier and Engineering Blueprint

> **Product Name:** OmniFree  
> **Brand Lockup:** Strategy 3 (High-Tech Capsule Lockup: `(∞) [OMNI][FREE]`)  
> **Tagline:** Autonomous Multi-AI Council Workstation  
> **Creator Attribution:** Crafted with pride by Mahi ([@EHMahi9](https://github.com/EHMahi9))  
> **Project Directory:** `/home/ebhulhasanmahi/Code/01_products/multi-ai/omnifree-feat-real` (Reference: `orchestrator-main`)  
> **Last Synchronized:** December 5, 2026

---

## 1. Executive Summary and Commercial Strategy

OmniFree is a high-performance, autonomous software engineering desktop workstation built for resource-efficient development on modern Linux and Windows PCs. It replaces single-model chat interfaces and fragile browser web scrapers with a Mixture-of-Agents (MoA) Council powered by high-speed cloud APIs and direct local code execution via Google Antigravity (`agy -p`).

### Business Model: Free Single Models + Council Pro Paywall Gate
OmniFree combines a unified model catalog (`src/shared/models.ts`) with a freemium Stripe paywall:
- **Free Tier (Single-Model Direct Chat — Always Free):**
  - OpenCode-added models: `GPT-OSS 120B` and `GPT-OSS 20B` (Groq Free), `Nemotron 3 Ultra 550B` and `Gemma 4 31B` (OpenRouter Free).
  - Previous models preserved alongside them with automatic fallback chains: `Llama 3.3 70B` (`llama-3.3-70b-versatile`), `Qwen 2.5 Coder 32B` (`qwen-2.5-coder-32b`), and `DeepSeek R1 Free` (`deepseek/deepseek-r1:free`).
  - Full local file explorer, prompt scratchpads, and offline Antigravity runner commands.
- **Council Pro Tier (Stripe Subscription / Credit Packs / License Key):**
  - Unlocks the **OmniFree Council** (simultaneous multi-model deliberation and synthesis) plus Pro catalog models (`Qwen3 Coder`, `DeepSeek R1 0528`, `DeepSeek V4 Flash`).
  - Accessible via Stripe Checkout (`STRIPE_COUNCIL_MONTHLY_URL` / `STRIPE_COUNCIL_CREDITS_URL`), Customer Portal (`STRIPE_PORTAL_URL`), or license key activation (`stripe-service.ts`).

---

## 2. Interface Anatomy: What Each Component Does

| Component | Engineering Function | User Interaction |
| :--- | :--- | :--- |
| **Left Sidebar (Expandable and Collapsible)** | Houses project navigation, pinned threads, recent session history, and quick workspace filters. | Click the left toggle button (`<|` / `|>`) to collapse or expand. Width is adjustable. |
| **Settings Gear (Bottom-Left)** | Global configuration hub located at the bottom-left of the sidebar. | Opens a 5-tab dialog for General Preferences, Google Sign-in / Profile, Theme Switcher, Model API Keys, and Billing Status. |
| **Center Work Area (Council & Single Chat)** | Primary interaction zone. Renders either standard chat turns or the full Council Consensus Card with role cards, consensus breakdown, and code diffs. | Switch between free single models, Free Council, and gated Paid Catalog entries via the composer dropdown. |
| **Right Terminal / Execution Pane** | Integrated live process monitor for Google Antigravity (`agy -p`). Displays streaming stdout/stderr, test passes/fails, and git diff statistics. | Toggleable via the right titlebar button. Can be hidden during discussion and expanded during active build tasks. |
| **Window Frame & Titlebar** | Minimalist frameless titlebar with window controls (minimize, maximize, close), dual panel toggles, and the OmniFree capsule lockup. | Seamless desktop integration without intrusive browser chrome or cluttered headers. |

---

## 3. Brand Identity System

### 1. Brand Concept and Naming Selection
- **Evaluated Concepts:** `FreeSeek`, `OmniFree`, `OpenRelay`, `NexusFlow`.
- **Selected Brand:** **OmniFree** — signifies comprehensive model coverage, developer freedom, and zero cloud lock-in.
- **Creator Signature:** Clean `by Mahi` badge permanently integrated across application headers, splash screens, and documentation.

### 2. Selected Logo Lockup: Strategy 3 (The High-Tech Capsule Lockup)
- **Geometry:** Vector Tripartite Aurora Infinity Mark (`OmniFreeLogo.tsx`).
- **Color Palette:**
  - **Electric Cyan (`#06b6d4`):** System Architecture & Blueprinting.
  - **Cyber Violet (`#8b5cf6`):** Deep Reasoning and Security Auditing.
  - **Emerald Matrix (`#10b981`):** Code Synthesis and Precision.
  - **Sky Spark (`#38bdf8`):** Unifying crest node.
- **Chassis:** High-tech frosted dark container with clean typography and zero emojis.

---

## 4. Technical Architecture: What Was Reused vs Created

### Reused from `orchestrator-main` (`multi-ai-orchestrator` reference):
- **Core Electron Shell:** Frameless window management, secure preload script, and cross-platform IPC messaging contracts.
- **Mixture-of-Agents Consensus Engine:** Adapted 3-phase deliberation logic (`src/main/consensus/council-moa.ts`, `council-engine.ts`).
- **Antigravity CLI Bridge:** Process spawn controller triggering `agy -p "<prompt>" --json` in the user's active workspace (`src/main/execution/engine.ts`).
- **Cryptographic Packet Signer:** SHA-256 decision packet integrity verification.

### Newly Built in `omnifree-feat-real`:
- **Unified Catalog & Fast API Providers (`src/shared/models.ts`, `src/main/providers/`):**
  - `groq-provider.ts`: Ultra-fast REST client for Groq models.
  - `openrouter-provider.ts`: Client for OpenRouter models.
  - `api-manager.ts`: Consolidated catalog router with fallback handling.
- **Billing Service & Paywall Gate (`src/main/billing/`):**
  - `stripe-service.ts`: Entitlement and deferred Stripe integration boundary.
  - `CouncilPaywallModal.tsx`: Honest gate blocking unconfigured paid-catalog access until a live Stripe backend is wired.
- **Authentic Antigravity Desktop UI (`src/renderer/src/`):**
  - Redesigned `Titlebar.tsx` with dual sidebar toggles and clean branding lockup.
  - Redesigned `ModernSidebar.tsx` with collapsible folders, clean zero-emoji list items, and bottom-left Settings gear.
  - `SettingsModal.tsx` with tabs: General, Google Sign-in, Themes, Model APIs, Billing.
  - `ModernComposer.tsx` with model catalog selector and paid-model gating.
  - `ModernAppLayout.tsx` with dual sidebar toggles and integrated right terminal pane.

---

## 5. Milestone Execution Tracker

| Milestone | Task Description | Status | Verification Target |
| :--- | :--- | :---: | :--- |
| **M1: Brand and Scaffolding** | Establish Strategy 3 branding, vector SVG, creator credit, and clean workspace scaffold | **Completed** | Clean TypeScript builds for renderer and main |
| **M2: Master Implementation Plan** | Comprehensive blueprint artifact and Notion dossier synchronization | **Completed** | Artifact and dossier file synchronized |
| **M3: Fast Model Adapters** | Implement `groq-provider.ts`, `openrouter-provider.ts`, `api-manager.ts`, and `src/shared/models.ts` | **Completed** | Clean build and data-driven model catalog |
| **M4: Billing Gate & Entitlements** | Implement `stripe-service.ts` and `CouncilPaywallModal.tsx` (deferred Stripe backend boundary) | **Completed** | Paid models gated; free catalog active |
| **M5: Desktop UI Overhaul** | Dual sidebar toggles, bottom-left settings modal, in-composer selector, zero-emoji typography | **Completed** | `vite build` clean, zero emojis across `src/` |
| **M6: Antigravity Execution Bridge** | Wire execution bridge and cross-platform workspace fallback (`workspaceRoot`) | **Completed** | 145 unit/integration tests passing |
| **M7: Linux Migration & Packaging** | Relocate project to Linux (`/home/ebhulhasanmahi/Code/01_products/multi-ai/omnifree-feat-real`), build AppImage/deb/snap packages | **Completed** | `release/` packages generated; `npm run typecheck`, `build`, `test` green |

---

## 6. Continuous Engineering Activity Log

- **2026-11-23 17:38:** Selected Brand Strategy 3 (High-Tech Capsule Lockup `(∞) [OMNI][FREE] by Mahi`). Created vector SVG components.
- **2026-11-23 18:25:** Verified interactive UX preview (`omnifree-authentic-antigravity-ux.html`) confirming zero emojis, dual toggles, bottom-left settings gear, and paywall gate.
- **2026-11-23 18:42:** Full production build (`npm run build`) succeeded across Electron Main and Renderer.
- **2026-12-03 15:07:** Migrated workspace to Linux at `/home/ebhulhasanmahi/Code/01_products/multi-ai/omnifree-feat-real`, updated `src/shared/models.ts` catalog (`GPT-OSS 120B/20B`, `Nemotron 3 Ultra`, `Gemma 4 31B` free; paid models gated as deferred), and packaged Linux targets (`.AppImage`, `.deb`, `.snap`).
- **2026-12-05 03:51:** Audited restored repo after OS migration: replaced legacy Windows fallback path (`D:\code\Python\Dr. Md. Momenul Islam`) in `src/main/main.ts` with `workspaceRoot`, removed remaining legacy emojis from `CockpitPanel.tsx`, `ExecutionPanel.tsx`, `Titlebar.tsx`, `orchestrator.ts`, `engine.ts`, `loop-controller.ts`, and `review/orchestrator.ts`, and verified `typecheck`, `build`, and all `145` tests pass.
- **2026-12-05 04:17:** Resolved all 5 Codex review blockers plus test and packaging fixes: (1) gated legacy file-driven DOM bridge (`prompt:requested`, navigation, script evaluation, attachment) behind `OMNIFREE_ENABLE_LEGACY_DOM=1` with startup stale-request rejection and per-request atomic files (`requests/<id>.json`, `responses/<id>.json`); (2) labeled Demo Billing clearly across Paywall/Settings/Titlebar and added atomic `reserveCredit`/`settleCredit`/`releaseCredit` lifecycle across both `council:query` and `omni:query`; (3) added `SecretStore` using Electron `safeStorage` (`userData/omnifree-secrets.json`) with memory-only warning fallback when OS keyring is unavailable, masked-only settings IPC, `userData/sessions` migration preserving existing chats, `.gitignore` exclusions, and `git rm -r --cached .orchestrator`; (4) kept `AbortController`/timeout active through `fetchJson` and `streamSse` body reads; (5) forwarded bounded session history (`buildBoundedHistoryMessages`) through both single-model and Council paths and separated Quorum from heuristic Synthesis Score; (6) made `integration.audit.mjs` cross-platform and added `homepage` for `.deb` packaging (`160/160` tests + AppImage & `.deb` passing).
- **2026-12-05 04:39:** Completed second QA remediation & Markdown UI pass: (1) deferred `SecretStore` evaluation until `app.whenReady()`, scoped `FastApiManager.testProvider()` strictly to test calls without mutating saved credentials, and awaited `settings:set` before showing save notices; (2) propagated explicit `cancelled`/`stopped` states in `CouncilEngine`, `FastApiManager`, `main.ts`, and UI so Stop aborts fallback synthesis and releases credits without charging; (3) tracked migrated sessions in `.migrated.json` so deleted chats stay deleted across restarts; (4) awaited `logStream.end()` flush and cleared `NODE_TEST_CONTEXT` for deterministic `integration.audit.mjs` output, enforced strict `<= maxChars` history budgeting, and disabled `orchestrator_ask_provider` on the MCP server when legacy DOM mode is off; (5) shipped safe Markdown parser (`src/shared/markdown.ts` + `MarkdownRenderer.tsx`), live streaming Markdown, `Stopped` badge preserving partial text, smart near-bottom auto-scroll, single-model vs Council card layout, and modal Escape/ARIA accessibility (`166/166` tests + AppImage & `.deb` passing).
