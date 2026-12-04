# Multi-AI Relay Companion — MVP Specification v0.1

## Product goal
Let a user start with one idea and manually relay structured prompts between their existing ChatGPT and Gemini website sessions without using paid model APIs. The user retains control and can pause, resume, change switches, or stop at any point.

## Confirmed defaults
- ChatGPT → Gemini: ON
- Gemini → ChatGPT: ON
- Maximum successful relay handoffs: 4
- Initial provider: ChatGPT
- Final builder: Antigravity, via a user-copied Markdown handoff

## Functional requirements
1. Capture a project idea and choose the starting provider.
2. Generate a structured initial prompt.
3. Manually paste a provider response into the companion.
4. Save provider replies in an ordered transcript.
5. Route from the replying provider to the other provider only when its switch is ON.
6. Count a relay step when a next-provider prompt is prepared; because the provider site is not controlled, do not claim the prompt was actually submitted.
7. Prevent any fifth relay handoff when the limit is four.
8. Let a user pause/resume or stop the session.
9. Allow switches and step limit to be changed during a session; changes apply to future handoffs only.
10. Prepare a synthesis/finalization prompt from the idea and transcript.
11. Accept the final response and generate a structured Antigravity handoff prompt.
12. Copy prompts/handoff via a user gesture and download a Markdown handoff.
13. Persist the current session and preferences in localStorage.
14. Provide a reset/new-session action.

## Non-functional requirements
- No backend required for MVP.
- No API keys or third-party API calls.
- Never automatically scrape, read, or submit content to ChatGPT/Gemini in this version.
- Clearly distinguish copying/preparing a prompt from actually sending it to an AI.
- TypeScript strict mode and production build.

## Acceptance criteria
- Initial prompt contains the user idea and asks for a useful first plan.
- Both directions are ON by default.
- Turning a direction OFF prevents a relay across that direction and displays a clear message.
- Every prepared cross-provider prompt increments the count by exactly one; the UI clearly states it cannot verify submission on the provider site.
- Count cannot exceed the configured maximum.
- A receiver may reply after the fourth handoff, but no fifth handoff can be prepared.
- Pausing prevents new handoffs until resumed.
- Finalization prompt contains the idea and transcript; final plan can be saved.
- Handoff includes project idea, final plan, transcript, constraints and explicit instruction to inspect the repo before edits.
- A fresh page load restores session data from localStorage.
- `npm run typecheck` and `npm run build` pass.

## Later, gated work
Provider-specific integrations must be checked against current terms and official supported mechanisms before implementation. No automatic web-page extraction or click automation is assumed approved.
