# Architecture Decision Record — Prototype 0.1.3

## Chosen shape
Chrome Manifest V3 extension with a side panel, background service worker, and a separate content adapter per provider. This keeps orchestration state separate from provider-specific DOM interactions and avoids API keys.

## Relay state machine
`idle → running → waiting-chatgpt/gemini → running → complete`; users can pause, resume, or stop. Maximum steps are clamped to 1–4. With both directions enabled, the relay starts at ChatGPT and alternates providers. If the next direction is disabled, the relay ends rather than silently violating the selected directions.

## Provider adapters
Provider selectors are versioned compatibility assumptions, not stable public APIs. ChatGPT adapter supports both the legacy role markers and the newer signed-in Chat/Work layout's search-unit markers. Before submitting, the adapter stages and verifies the complete prompt, clicks an enabled send control, then verifies submission before looking for a new assistant answer. The current DOM layout requires `data-content-search-unit-key` fallbacks because recent reports show that legacy `data-message-author-role` markers may be absent. ChatGPT uses a verified paste event for multi-line prompts. Gemini now tries `document.execCommand("insertText")` first because a synthetic paste event is untrusted and the current rich-text editor rejected it in the user’s live test; synthetic paste remains a verified fallback. Both adapters require the complete visible prompt to match before clicking Send.

Gemini has independent composer and response-root selectors. Both adapters surface DOM counts in errors so future failures can be diagnosed without blindly extending timeout values.

## Security / privacy boundaries
- The extension does not ask for passwords or tokens.
- Host access is limited to `chatgpt.com` and `gemini.google.com`.
- Prompt/response text stays in local extension storage/transcript; no third-party backend is used.
- Never bypass CAPTCHA, login, rate limits, or access controls.

## Validation status
- Static syntax checks, manifest JSON parsing, ChatGPT and Gemini local DOM fixture smoke tests, and ZIP integrity are included for 0.1.3.
- Not yet validated live in the user's signed-in Gemini browser after the 0.1.3 change; live smoke testing is still required because selectors and editor behavior can change.
- Handoff currently downloads Markdown instead of directly controlling Antigravity.
