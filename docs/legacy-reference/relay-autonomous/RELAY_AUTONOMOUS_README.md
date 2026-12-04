# Multi-AI Relay — Autonomous Software Development Controller

Version **0.2.0** transforms Multi-AI Relay from a discussion bridge into a closed-loop **software development workflow controller**. It integrates DeepSeek into a 3-way planning cycle (`ChatGPT ➔ Gemini ➔ DeepSeek ➔ ChatGPT`), adds zero-copy programmatic task dispatch to **Google Antigravity** via the local automation bridge (`agy -p`), and establishes an evidence-based **AI review loop** where ChatGPT audits real test logs and diffs before approving milestones.

## What changed in 0.2.0

- **DeepSeek Web Automation (`content-deepseek.js`):**
  - Native composer discovery (`#chat-input`, textarea, contenteditable) on `https://chat.deepseek.com/*`.
  - Zero-draft overwrite protection and verified input staging.
  - Active generation & stop-button monitoring with bounded auto-wait.
  - Accurate extraction of completed assistant messages (handling `.ds-markdown` and thinking sections).
- **3-Way Collaborative Planning:**
  - **ChatGPT**: Lead Architect (system boundaries, core design, task breakdown).
  - **Gemini**: Feasibility & UX Reviewer (simplifications, edge cases, trade-offs).
  - **DeepSeek**: Code, Algorithmic & Performance Specialist (data models, concrete test cases, edge cases).
  - Configurable 3-way route switches in the side panel.
- **Google Antigravity (`agy -p`) Automated Dispatch Bridge (`antigravity-bridge.js`):**
  - Lightweight local automation runner on `http://localhost:8765`.
  - Zero copy-pasting: the extension dispatches the agreed task directly to the bridge.
  - Executes `agy -p "<task>" --json`, runs verification test commands (`npm test`, `tsc`), and captures git status diffs.
- **Evidence-Based AI Review Loop:**
  - Real execution evidence (exit code, stdout, stderr, changed files) is automatically injected back into the ChatGPT tab.
  - ChatGPT audits the actual logs against acceptance criteria.
  - Evaluates `APPROVED: TRUE / FALSE` and generates targeted corrective tasks if revisions are needed.
- **25-Test Automated Verification Suite:**
  - Expanded regression tests covering DeepSeek DOM adapters, 3-way cyclic routing, version synchronization, and bridge integration.

---

## Architecture & Workflow

```
[ ChatGPT (Lead Architect) ]
            │
            ▼ (Autonomous tab relay)
[ Gemini (Feasibility Review) ]
            │
            ▼ (Autonomous tab relay)
[ DeepSeek (Code / Algorithmic Review) ]
            │
            ▼ (Decision Packet Synthesized)
[ Antigravity Bridge (http://localhost:8765) ]
            │
            ▼ (child_process executes: agy -p "<task>" --json)
[ Real Execution Evidence (Exit code, stdout, diff) ]
            │
            ▼ (Auto-injected into ChatGPT tab)
[ ChatGPT Evidence Review (Pass / Auto-Retry Loop) ]
```

---

## Quick Reload & Setup Instructions

### 1. Start the Local Antigravity Automation Bridge
In terminal or by double-clicking `start-bridge.bat`:
```bash
node antigravity-bridge.js
```
The bridge runs on `http://localhost:8765`.

### 2. Reload the Chrome Extension
1. Open Chrome and go to `chrome://extensions`.
2. Ensure **Developer mode** is ON (top-right).
3. Click **Load unpacked** and select:
   `D:\Code\NEXT JS\multi-ai-relay-autonomous\extension`
   *(or click the circular Reload button if already loaded).*
4. Verify that the card displays **`Version 0.2.0`**.
5. Open your tabs and ensure you are logged in:
   - ChatGPT: `https://chatgpt.com`
   - Gemini: `https://gemini.google.com/app`
   - DeepSeek: `https://chat.deepseek.com`
6. Open the side panel. You will see:
   - Route switches: `ChatGPT ➔ Gemini`, `Gemini ➔ DeepSeek`, `DeepSeek ➔ ChatGPT`.
   - Antigravity & Verification Loop controls with Bridge status: `Connected (agy ready)`.

---

## Running the Automated Test Suite

```bash
node tests/automated-suite.cjs
```
All 25 automated unit and regression tests will execute and verify the system integrity.
