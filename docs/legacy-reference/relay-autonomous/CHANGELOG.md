# Changelog

## 0.1.9 — Specific generation detection, preflight false-positive resolution, and bounded auto-wait

- **Eliminated False-Positive "Gemini is already generating" Preflight Failures:**
  - Diagnosed that `isGenerating()` globally checked for Bengali "বন্ধ করুন", which is the standard Google localization for "Close" / "Dismiss" (dialogs, sidebars, banner controls), causing idle Gemini pages with any close button or banner to immediately report generation active.
  - Scoped generation state inspection via `getGenerationState()` specifically to the active conversation and composer scope (`input-area-v2`, `send-button-container`, and the trailing `model-response`).
  - Added strict exclusions for audio TTS playback controls (`aria-label*="audio"`, `aria-label*="playback"`, `aria-label*="listen"`, `aria-label*="পড়া বন্ধ করুন"`), microphone inputs, generic close/dismiss controls (`aria-label="বন্ধ করুন"`, `close`), and banners.
  - Scoped loading spinner detection (`.loading-indicator`, `mat-progress-spinner`) to the latest `model-response` instead of querying the global document, preventing unrelated background Angular Material spinners from blocking relays.
- **Implemented Bounded Auto-Wait & Auto-Resume:**
  - In both Gemini and ChatGPT content script preflights, if the model is genuinely generating an answer from an earlier turn, the relay automatically pauses and polls `waitForIdle(composer, timeoutMs)` (default 45s).
  - If generation completes within the window, the relay automatically resumes and stages the prompt without requiring user manual restart.
  - If generation remains busy beyond the timeout, the relay aborts cleanly with `ERR_PROVIDER_BUSY` and structured diagnostics without modifying the editor.
- **Enhanced Diagnostics:**
  - Added structured `generationReason` and `generationDetails` (`composer_stop_button`, `response_loading_indicator`, `response_streaming_attribute`, `idle`) to provider diagnostics.
- **Expanded Automated Test Suite (23 / 23 passing):**
  - Added Test 20: Gemini idle vs generating discrimination (stale buttons, close buttons, audio TTS buttons excluded).
  - Added Test 21: Bounded auto-wait in Gemini preflight resuming automatically when idle.
  - Added Test 22: Bounded auto-wait in Gemini preflight timing out safely with `ERR_PROVIDER_BUSY`.
  - Added Test 23: ChatGPT generation detection and bounded wait.

## 0.1.8 — Context duplication fix, conversation turn awareness, and prompt telemetry

- **Root cause resolution for context duplication:** Diagnosed and eliminated recursive context explosion in multi-turn relays. In prior versions, `promptFor()` unconditionally prepended the entire `Original idea:` and raw previous AI responses into every turn, causing models to quote and summarize previous turns in a "Russian doll" loop that bloated prompts from 4K to 13K+ characters.
- **Turn-aware prompt construction (`constructPromptForStep`):**
  - **Initiating Turn (Step 1):** Injects the user's `Original idea:` and requests a structured first-pass plan.
  - **Second Provider's First Turn (Step 2):** Injects `Original idea:` and the initiating AI's first-pass plan, instructing the model to provide critiques and additions without rewriting or duplicating the first plan.
  - **Continuing Turns (Steps 3, 4, etc.):** Recognizes that the provider is continuing in its own existing tab conversation (which already contains the original idea and prior turn). Does **not** re-inject the original idea; instead provides the latest critique/delta from the partner AI with explicit instructions: *"Do NOT repeat the original idea or rewrite the entire plan from scratch. Provide focused, incremental progress addressing the feedback above."*
- **Comprehensive Prompt & Step Telemetry:**
  - Added `promptCharCount`: Tracks exact character count of the staged prompt.
  - Added `includedTranscriptStepIds`: Tracks the exact predecessor step IDs incorporated into the prompt.
  - Added `promptFingerprint`: Generates a deterministic SHA-256 fingerprint (`sha256:...`) for prompt provenance.
  - Telemetry is stored on each step in `state.transcript`, recorded in `providerDiagnostics`, rendered on transcript cards in `sidepanel.js` (`X prompt chars [sha256:...]`), and exported in `buildHandoff()`.
- **Expanded Automated Test Suite (18 / 18 passing):**
  - Added Test 17: Validates non-recursive prompt construction across 4-step relays in both directions (`ChatGPT → Gemini` and `Gemini → ChatGPT`), verifying bounded linear context growth and omission of duplicate idea blocks in continuing turns.
  - Added Test 18: Validates prompt character counting, parent step ID tracking, and deterministic fingerprinting.

## 0.1.7 — Event-driven background/content architecture and Send-button exclusion

- **Immediate submission ACK:** Refactored `content-gemini.js` and `content-chatgpt.js` to acknowledge prompt staging immediately (`SUBMIT_STEP` returns `{ ok: true, status: 'submitted' }` in <1s), completely eliminating MV3 3-minute port timeout disconnects.
- **Independent event dispatch:** Content scripts emit independent `STEP_COMPLETED` and `STEP_FAILED` events to `chrome.runtime.sendMessage()`.
- **Stale event rejection:** Background service worker verifies `runId` and `stepId` against active run state, rejecting out-of-order or stale events.
- **Exclusion of non-send banner buttons:** Excluded `.inline-upgrade-banner-btn`, `inline-upgrade-banner-btn--see-usage`, and labels containing `usage`, `banner`, or Bengali `ব্যবহার দেখুন` from send button candidates.

## 0.1.6 — Gemini submission execution, framework synchronization, and telemetry provenance

- **Multi-event submission dispatch:** Dispatches full pointer and mouse event suite (`pointerdown`, `mousedown`, `pointerup`, `mouseup`, `click`) to both the `<button>` and inner targets (`.mdc-button__label`, `mat-icon`, `svg`, `span`), plus native `button.click()`.
- **Framework model synchronization:** Emits `beforeinput` with `inputType: 'insertText'`, bubbles `input`/`change` events up through Angular custom element boundaries (`rich-textarea`, `input-area-v2`), ensuring internal form state recognizes staged prompt text.
- **Strict send-button candidate filtering:** Excludes non-send controls (microphone, voice, mode-picker, upload, full-screen, instructions, attachment). Completely eliminated generic score inflation (+5 for any aria-label, +10 for any data-test-id), prioritizing verified `[data-test-id="send-button-container"]` and strong multilingual labels (`মেসেজ পাঠান`, `বার্তা পাঠান`, `send`).
- **Telemetry provenance isolation:** Separated `providerDiagnostics` by provider (`chatgpt` vs `gemini`) tagged with `runId`, `stepId`, and timestamp; prevented ChatGPT step 1 diagnostics from bleeding into Gemini step 2.
- **Post-click timeline telemetry:** Records composer length, user turn count, generation state, and send button enabled state across a structured timeline (pre-click, 100ms, 500ms, 1500ms, 4000ms).
- **Focused Enter keyboard fallback:** If the button click produces no change after 1500ms observation, safely attempts a focused Enter key event on the composer before reporting unconfirmed submission.
- **Structured submission confirmation states:** Implemented structured states (`submit_attempted`, `composer_cleared`, `user_turn_detected`, `generation_started`, `submitted`, `confirmation_timeout`).
- **Expanded test suite:** Added tests 11–14 in `tests/automated-suite.cjs` covering non-send control exclusion, exact 3,702-character prompt regression with Bengali `মেসেজ পাঠান` button, structured submission timeline telemetry, and telemetry provenance isolation.

## 0.1.5 — Centralized background state machine, dynamic versioning, robust rich-staging, and complete diagnostics

- Fixed critical `ReferenceError: userMessageElements is not defined` bug in `content-gemini.js` that caused silent message handling failure and unhandled exceptions on Gemini prompt entry.
- Fixed stale hard-coded `v0.1.3` UI label in `sidepanel.html`; the header version is now dynamically synchronized directly from `chrome.runtime.getManifest().version`.
- Added multi-line rich text staging in Gemini via `execCommand("insertHTML")` (with `<br>` linebreaks), `execCommand("insertText")`, synthetic paste, and Quill paragraph fallback, thoroughly validating that the complete staged prompt equals expected prompt before sending.
- Fixed false positive draft detection in Gemini: properly recognizes empty Quill editors marked with `ql-blank`, empty `<p><br></p>`, zero-width spaces, and placeholder attributes (`data-placeholder`, `aria-placeholder`) without mistaking an empty starter composer for a user draft.
- Added comprehensive assistant message collection in ChatGPT without early-return suppression, preventing false timeouts where a new assistant answer had completed inside modern search units or turn wrappers.
- Centralized the relay state machine in `background.js` with structured state transitions, unique `runId` and `stepId`, deterministic provider tab resolution, and automatic content-script injection via `chrome.scripting`.
- Added interactive collapsible Diagnostics view and "Copy diagnostics" button in side panel reporting version, build hash, active tab, resolved tabs, composer status, button candidates, and structured error codes.
- Added automated verification test suite (`tests/automated-suite.cjs`) covering all 10 core regression scenarios.

## 0.1.4 — Gemini composer targeting and Send diagnostics

- Composer resolution now prefers the actual Gemini `input-area-v2` / `rich-textarea` / `.ql-editor` path, instead of taking the last generic contenteditable node.
- Visibility checks now ignore hidden, inert, transparent, zero-size, and off-screen duplicate editors.
- After `execCommand("insertText")`, the adapter dispatches a framework-facing input/change notification and still verifies the exact text before proceeding.
- Send detection is scoped to Gemini's input area and recognizes the `data-test-id="send-button-container"` pattern and `.send-button` in addition to multilingual labels.
- Timeout diagnostics now report the chosen composer, its visible geometry/ancestors, Gemini input-area counts, and visible send-button candidates.
- These changes address the screenshot where the side panel showed the draft but Gemini's visible composer remained empty and no enabled Send button was found.
- Added regression test for composer resolution prioritization and Send-button detection.

### Research references for 0.1.4

- Open-source Gemini adapter uses `.ql-editor[contenteditable="true"]` and send selectors for English and Chinese labels: https://github.com/afumu/openteam/blob/main/src/content/sites/gemini.ts
- A recent multi-AI browser adapter documents `input-area-v2`, `.text-input-field`, and `[data-test-id="send-button-container"] button`: https://greasyfork.org/en/scripts/545883-ai-conversation-navigator/code
- Another current provider adapter lists `div.ql-editor`, `button.send-button`, and `button[aria-label*="Send message"]`: https://github.com/YosefHayim/ai-browser-bridge/blob/main/src/features/providers/gemini/geminiPage.ts

These are third-party implementation references, not an official Google Gemini DOM contract. Live signed-in testing is still required.

# Changelog

## 0.1.3 — Gemini rich-text insertion fix

- Replaced paste-only insertion with a verified `document.execCommand("insertText")` attempt that goes through the browser editing pipeline.
- Kept synthetic plain-text paste as a fallback and verify the entire prompt before clicking Send.
- If insertion is partial or unsupported, the adapter tries to clear only the content it just inserted; if that cannot be verified, it stops and tells the user to inspect the composer.
- Added `tests/gemini-rich-editor-smoke.cjs` to model the observed failure (synthetic paste is ignored) and check the new insertion path.
- Bumped extension version to 0.1.3.

### Research references for 0.1.3

- Chrome documents that `dispatchEvent()`-generated events have `isTrusted === false`: https://googlechrome.github.io/samples/event-istrusted/index.html
- A third-party browser-extension project documents `execCommand("insertText")` as a strategy for rich editors and identifies Gemini injection instability after UI changes: https://github.com/mamatvaj/ai-context-bridge
- A recently updated implementation note discusses why direct `textContent` mutation can desynchronize a rich editor’s internal state and why the editing pipeline is often preferable: https://zenn.dev/repech/articles/65718dbb865b27?locale=en
- A W3C editing discussion dated 2026-10-02 notes that Chrome content-script `execCommand` emits input events similar to user editing actions, while documenting an event-detail difference: https://lists.w3.org/Archives/Public/public-webapps-github/2026Oct/0042.html

These are browser-platform documentation and third-party implementation reports, not an official Gemini DOM contract. Live signed-in testing is still required.

## 0.1.2 — Current ChatGPT layout compatibility

- Added the logged-in Chat/Work layout's assistant search-unit markers while retaining older ChatGPT selectors.
- Added support for the current composer form and a sibling action-bar completion signal.
- Multi-line prompts in rich-text editors are staged through a verified plain-text paste; incomplete staging fails before Send.
- Added submission confirmation and selector-count diagnostics.
- Improved Gemini response-root deduplication and prompt staging.
- Added a dependency-free smoke test for the current ChatGPT DOM contract.

### Research references

- GitHub issue documenting the current Chat/Work layout and missing legacy markers: https://github.com/steipete/oracle/issues/517
- Follow-up adapter change documenting `data-content-search-unit-key` units and the sibling action bar: https://github.com/steipete/oracle/pull/520
- Multi-line ProseMirror prompt handling report: https://github.com/steipete/oracle/pull/522
- Chrome content-script injection and lifecycle documentation: https://developer.chrome.com/docs/extensions/reference/manifest/content-scripts
- Chrome extension messaging documentation: https://developer.chrome.com/docs/extensions/develop/concepts/messaging

These references are third-party implementation reports and Chrome documentation, not a public ChatGPT DOM contract. Live signed-in testing is still needed.
