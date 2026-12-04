# Multi-AI Relay Companion

A local-first, API-free prototype for coordinating a conversation between the ChatGPT and Gemini websites. It models your two switches, a four-transfer limit, pause/resume, a transcript, and a final Antigravity handoff.

## Important scope note

This version **does not access, read, scrape, or control either AI website**. You manually copy an AI answer from ChatGPT or Gemini and paste it into the companion. The companion builds a well-structured next prompt, copies it to your clipboard when you click Copy, and gives you a button to open the destination website. You still paste and submit the prompt yourself.

This keeps the first version API-free and avoids storing provider credentials. Do not add automated website extraction or submission without first confirming it is permitted by the relevant provider's terms and supported integration methods.

## Requirements

- Node.js 20.19+ or 22.12+
- npm
- A current browser

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite, usually `http://localhost:5173`.

## Validate / production build

```bash
npm run typecheck
npm run build
npm run preview
```

## Workflow

1. Write your idea and choose the starting website.
2. Start a session, copy the generated starting prompt, open the selected AI, paste it, and submit it there.
3. Copy the AI's reply yourself and paste it into the response box.
4. Select **Save response & prepare relay**. If the source-to-destination switch is enabled and fewer than four successful relays have been prepared, the next prompt is created.
5. Copy the prompt, open the target website, and submit it manually.
6. At the relay limit (or earlier), prepare a finalization prompt, submit it to the selected AI, then paste its final plan back into the companion.
7. Copy or download the Antigravity handoff Markdown and give it to Antigravity yourself.

## Relay step definition

One relay step means one cross-AI handoff prompt prepared by the companion. The companion cannot verify whether you pasted or sent it in the provider website. The maximum is four, so after the fourth prompt is prepared the receiving AI may respond, but the companion will not prepare a fifth cross-AI handoff. The finalization prompt is not counted as a relay step.

## Data and privacy

Session and switch settings are stored in this browser's `localStorage`. Nothing is sent to a server by this app. Clear the session with **New session** or clear this site's local storage from your browser settings. Avoid pasting secrets, access tokens, or sensitive data into AI conversations.

## Current MVP boundaries

- No AI API keys and no paid AI API usage.
- No automatic website reply capture.
- No automated form submission to ChatGPT or Gemini.
- No direct Antigravity desktop control; the project handoff is copied or downloaded for you to give to Antigravity.
- Works as a local web app; it can be hosted as static files, but browser storage remains local to each browser.
