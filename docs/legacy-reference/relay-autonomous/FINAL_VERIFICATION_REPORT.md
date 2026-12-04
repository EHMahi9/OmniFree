# Multi-AI Relay v0.1.9 — Final Verification Report

**Date:** 2026-10-20  
**Release Version:** `0.1.9`  
**Build Fingerprint:** `7385863b8264e776`  
**Active Extension Directory:** `D:\Pictures\Download\multi-ai-relay-autonomous-prototype\multi-ai-relay-autonomous\extension`  
**Extension ID:** `loocbailnggolbmpejcdgpagbdkdapmc`  

---

## 1. Executive Summary

Multi-AI Relay has been updated from `v0.1.8` to `v0.1.9` to eliminate the preflight failure where starting a relay on an idle Gemini page with an existing response immediately terminated at `0 / 4 steps` with:
`[ERR_PROVIDER_EXECUTION] Gemini is already generating a response. Wait for it to finish, then start the relay again.`

In `v0.1.9`:
1. **Root Cause Resolved:** The detector `isGenerating()` globally queried for elements matching `'button[aria-label*="বন্ধ করুন" i]'`. In Bengali, "বন্ধ করুন" means "Close" / "Dismiss", matching any banner, modal, or drawer close button on the page. Furthermore, background Angular `mat-progress-spinner` elements and audio/TTS playback buttons ("পড়া বন্ধ করুন" / "Stop reading") triggered false positives.
2. **Specific, Scoped Generation Detection:** Generation detection is now scoped to the active conversation and composer container (`input-area-v2`, `send-button-container`, and the trailing `model-response`). All close, audio playback, microphone, and banner controls are strictly excluded.
3. **Bounded Auto-Wait & Auto-Resume:** If Gemini or ChatGPT is legitimately busy when a step starts, the extension does not throw an immediate fatal error. Instead, it enters a bounded wait loop (default 45s) polling for idle. Once the model finishes, the relay automatically proceeds to stage and submit the prompt without requiring user manual restart. If generation remains blocked past the timeout, it produces a clean `ERR_PROVIDER_BUSY` abort with diagnostics.
4. **Automated Verification:** All **23 / 23 automated tests** pass, verifying idle vs. generating discrimination, exclusion of stale/close/audio controls, auto-wait resumption, and timeout safety.
5. **Backups Preserved:** Pre-change checkpoints `multi-ai-relay-backup-v0.1.6`, `multi-ai-relay-backup-v0.1.7`, and `multi-ai-relay-backup-v0.1.8` are preserved in `D:\Pictures\Download`.

---

## 2. Root Cause Analysis

### Issue A: Gemini Preflight False-Positive ("already generating")
- **Mechanism:** In `v0.1.8`, `isGenerating()` queried the entire document using broad selectors:
  ```javascript
  const selectors = [
    'button[aria-label*="Stop" i]',
    'button[aria-label*="থামুন" i]',
    'button[aria-label*="বন্ধ করুন" i]', // BUG: Matches generic Close/Dismiss buttons!
    'button[aria-label*="জেনারেট করা বন্ধ করুন" i]',
    '.loading-indicator',
    'mat-progress-spinner',              // BUG: Matches background/sidebar Material spinners!
    '[aria-busy="true"]'                 // BUG: Matches sidebar drawer live regions!
  ];
  return selectors.some(selector => queryVisible(selector).length > 0);
  ```
- **Bengali Localization Conflict:** In Google Bengali localization:
  - "Close" (e.g. close banner, close menu, dismiss prompt) is translated as **"বন্ধ করুন"**.
  - "Stop reading" (TTS speech playback) is translated as **"পড়া বন্ধ করুন"**.
  - As a result, any page containing a visible banner dismiss button, sidebar close button, or audio listen control caused `isGenerating()` to return `true` continuously on an idle page.
- **Immediate Preflight Throw:** In `content-gemini.js` preflight, seeing `isGenerating() === true` caused an immediate unhandled throw, rejecting `SUBMIT_STEP` and locking the relay at `0 / 4 steps`.

### Issue B: Third-Party Extension Errors on DevTools Errors Page
- Diagnostics proved that the `runner.html` CSP violation was triggered by AdBlock (`gighmmpiobklfepjocnamgkkbiglidom`) and `contentInt.js` localStorage SecurityError belonged to Stylish (`fjnbnpbmkenffdnngjfgmeleoegfcffe`).
- Content script listener registration was hardened in `v0.1.8` with `registerMessageListener()` checking `window.top === window.self`, ensuring execution in the ISOLATED world, and maintaining reload idempotency.

---

## 3. Changes Implemented in v0.1.9

### 1. `extension/src/content-gemini.js`
- Implemented `getGenerationState(composer = findComposer())`:
  - **Composer Stop Button:** Inspects buttons within `composerScope(composer)` (`input-area-v2`, `[data-test-id="send-button-container"]`). Requires positive stop evidence (`data-test-id="stop-button"`, `class="stop-button"`, `mat-icon[data-mat-icon-name="stop"]`, or explicit stop phrases: "Stop response", "Stop generating", "থামুন", "থামান", "জেনারেট করা বন্ধ করুন").
  - **Negative Exclusions:** Explicitly skips audio/TTS playback (`audio`, `speech`, `playback`, `listen`, `পড়া বন্ধ`), microphone controls, and generic dismiss/close controls (`aria-label="বন্ধ করুন"`, `close`, `dismiss`).
  - **Response Streaming:** Scoped to the latest visible `model-response` node in the active chat view. Checks if that specific node has `aria-busy="true"`, `class="streaming"`, or contains a visible loading indicator/spinner.
- Implemented `waitForIdle(composer, timeoutMs, pollIntervalMs)`:
  - Polling wait loop checking `getGenerationState(composer)`.
- Updated `handleMessage()`:
  - At preflight, if `getGenerationState()` is busy, waits up to bounded timeout (`waitBusyTimeoutMs`, default 45s).
  - Automatically resumes and stages prompt when model becomes idle.
  - Aborts cleanly with `ERR_PROVIDER_BUSY` and structured diagnostics on timeout.
- Enhanced `diagnostics()`:
  - Exposes `generating`, `generationReason`, and `generationDetails` (`composer_stop_button`, `response_loading_indicator`, `response_streaming_attribute`, `idle`).

### 2. `extension/src/content-chatgpt.js`
- Implemented symmetric `getGenerationState(composer = findComposer())` and `waitForIdle(composer, timeoutMs)`.
- Scoped stop button detection to composer form (`form[data-chatgpt-composer]`, `button[data-testid="stop-button"]`).
- Added bounded auto-wait and auto-resume in `handleMessage()` preflight with `ERR_PROVIDER_BUSY` fallback.
- Enhanced `diagnostics()` with `generationReason` and `generationDetails`.

### 3. `extension/manifest.json` & `extension/src/sidepanel.html`
- Version incremented to `0.1.9`.
- UI version badge updated to `v0.1.9`.

### 4. `extension/src/build-info.js`
- Version `0.1.9`, build hash `7385863b8264e776`, timestamp `2026-10-20T13:58:52.025Z`.

---

## 4. Automated Verification Results

**Test Suite:** `tests/automated-suite.cjs`  
**Result:** **23 / 23 Tests PASSED** (0 failed, 0 skipped)

| # | Test Description | Result |
|---|---|:---:|
| 1 | Empty Gemini editor with ql-blank is recognized as empty | PASS |
| 2 | A real draft in Gemini is detected and is never overwritten | PASS |
| 3 | Hidden/duplicate composer elements are ignored in favor of visible active composer | PASS |
| 4 | Full prompt staging validates exact text and refuses to send on truncation | PASS |
| 5 | Missing/disabled Send button produces useful diagnostics without submission | PASS |
| 6 | ChatGPT response detection ignores old responses and resolves only on a new completed assistant response | PASS |
| 7 | Run state does not double-send on duplicate mutations/retries | PASS |
| 8 | Pause/Resume/Stop and max-step count behave deterministically | PASS |
| 9 | Stale build/version mismatch is detectable | PASS |
| 10 | Build/package contains the source version whose UI label is displayed (`0.1.9`) | PASS |
| 11 | Non-send controls (mic, mode-picker, upload, fullscreen, instructions) are excluded from candidates | PASS |
| 12 | Exact regression of 3,702-char prompt with Bengali Send button verified with single-click submission | PASS |
| 13 | Structured submission timeout states and timeline telemetry verified | PASS |
| 14 | Telemetry provenance strictly separated between ChatGPT and Gemini | PASS |
| 15 | Upgrade banner and generic non-send controls excluded from send candidates | PASS |
| 16 | Immediate submission ACK, event dispatch, and stale event rejection verified | PASS |
| 17 | Prompt construction prevents recursive context duplication across 4 steps in both directions | PASS |
| 18 | Prompt character count, step ID tracking, and deterministic fingerprint telemetry verified | PASS |
| 19 | Content script execution environment resilience (MAIN world, iframe, reload) verified for ChatGPT and Gemini | PASS |
| 20 | Gemini idle vs generating discrimination (stale buttons, close buttons, audio TTS buttons excluded) | PASS |
| 21 | Bounded auto-wait in Gemini preflight resuming automatically when idle | PASS |
| 22 | Bounded auto-wait in Gemini preflight timing out safely with `ERR_PROVIDER_BUSY` | PASS |
| 23 | ChatGPT generation detection & bounded wait verified | PASS |

### DOM Contract Smoke Tests
- `tests/chatgpt-dom-contract-smoke.cjs`: **PASS**
- `tests/gemini-composer-send-smoke.cjs`: **PASS**
- `tests/gemini-rich-editor-smoke.cjs`: **PASS**

---

## 5. Live Browser Verification Protocol

### A. Extension Reload Procedure
1. In Google Chrome, navigate to `chrome://extensions`.
2. Locate **`Multi-AI Relay (Prototype)`** (ID: `loocbailnggolbmpejcdgpagbdkdapmc`).
3. Click the **Reload** button (circular arrow).
4. Verify the card displays: **`Version 0.1.9`**.
5. Clear any prior errors on the card by clicking **Errors → Clear all**.

### B. Gemini Preflight Verification (Start with Gemini)
1. Open the signed-in Gemini tab (`https://gemini.google.com/app/...`) where an earlier completed response is displayed.
2. In the Multi-AI Relay side panel:
   - Configure **Start with: Gemini**.
   - Configure **Maximum relay steps: 4**.
   - Enter a test prompt: *"Plan a lightweight local event bus for Chrome extensions. Focus on event deduplication."*
3. Click **Start relay**:
   - **Expected Observation:** Relay does NOT fail at `0 / 4 steps`.
   - Diagnostics report `generating: false, generationReason: "idle"`.
   - Prompt stages and submits smoothly into Gemini.
   - Advances to `Complete (4 / 4 steps)` across 4 alternating turns.

### C. Genuinely Busy Bounded Auto-Wait Smoke Test
1. Manually enter a prompt into Gemini and press Enter.
2. While Gemini is actively generating its response (streaming text), immediately click **Start relay** in the side panel.
3. **Expected Observation:**
   - Preflight logs: `[Multi-AI Relay] Gemini is currently generating a response. Waiting for it to finish...`
   - Relay stays in `staging_gemini_prompt` without erroring.
   - As soon as Gemini finishes its answer, relay logs: `[Multi-AI Relay] Gemini finished generating and is now idle. Proceeding with prompt staging.`
   - Prompt is staged and sent automatically.

---

## 6. Release Artifacts & SHA-256 Hashes

| Package | Path | SHA-256 Hash |
|---|---|---|
| Extension Unpacked | `D:\Pictures\Download\multi-ai-relay-autonomous-prototype\multi-ai-relay-autonomous\extension` | `7385863b8264e776` (Build Hash) |
| Extension Release ZIP | `D:\Pictures\Download\multi-ai-relay-extension-v0.1.9.zip` | `A331E9B17DA83CA594035512B3C75C0BC0E33764701452954EAE7A780C173457` |
| Full Prototype ZIP | `D:\Pictures\Download\multi-ai-relay-autonomous-prototype.zip` | `8D813C217B2D676D18E4630CB70CD294CAAB9139B615A857C80B0C6673CCA5D9` |

### Rollback Checkpoints Preserved
- `v0.1.6`: `D:\Pictures\Download\multi-ai-relay-backup-v0.1.6`
- `v0.1.7`: `D:\Pictures\Download\multi-ai-relay-backup-v0.1.7` & `multi-ai-relay-extension-v0.1.7.zip.bak`
- `v0.1.8`: `D:\Pictures\Download\multi-ai-relay-backup-v0.1.8` & `multi-ai-relay-extension-v0.1.8.zip.bak`
