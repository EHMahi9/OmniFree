import { BaseProviderAdapter } from './base';
import type { ProviderId, ProviderStatusType } from '../../shared/types';
import { buildClaudeSendScript } from './claude-dom';

export class ClaudeAdapter extends BaseProviderAdapter {
  public readonly id: ProviderId = 'claude';
  public readonly name = 'Claude (Auditor)';
  public readonly loginUrl = 'https://claude.ai';
  public readonly quotaProtected = true;

  private activeSubmissionPrompt: string | null = null;

  constructor() {
    super();
    // Claude is opt-in and disabled by default to guard user's free quota
    this.status = 'disabled';
    this.lastMessage = 'Claude is quota-protected and disabled by default. Enable in Mission Control to activate.';
  }

  public async checkStatus(): Promise<ProviderStatusType> {
    if (!this.window || this.window.isDestroyed()) {
      await this.initialize();
    }
    if (!this.window || this.window.isDestroyed()) {
      return this.status;
    }

    const currentUrl = this.window.webContents.getURL();
    if (currentUrl.includes('/login')) {
      this.setStatus('login_required', 'Claude login page detected. Click Show/Login to sign in.');
      return 'login_required';
    }

    const probeResult = await this.evaluate<{
      hasCloudflare: boolean;
      hasLoginInput: boolean;
      hasPromptInput: boolean;
      isRateLimited: boolean;
      rateLimitMessage?: string;
    }>(`
      (() => {
        // 1. Cloudflare Challenge Detection
        const cfSelectors = [
          '#challenge-stage',
          'iframe[src*="challenges.cloudflare.com"]',
          'iframe[src*="turnstile"]'
        ];
        const hasCloudflare = cfSelectors.some(sel => !!document.querySelector(sel));

        // 2. Login Prompt Detection
        const loginSelectors = [
          'input[type="email"]',
          'button[data-testid="login-button"]',
          'a[href*="/login"]'
        ];
        const hasLoginInput = loginSelectors.some(sel => !!document.querySelector(sel));

        // 3. Prompt Input Detection in Claude
        const inputSelectors = [
          'div[contenteditable="true"].ProseMirror',
          'fieldset div[contenteditable="true"]',
          'div[contenteditable="true"][role="textbox"]',
          'div[contenteditable="true"]'
        ];
        const hasPromptInput = inputSelectors.some(sel => {
          const el = document.querySelector(sel);
          return el && (el.offsetWidth > 0 || el.offsetHeight > 0);
        });

        // 4. Rate Limit / Quota Exhaustion Detection
        const bodyText = document.body ? document.body.innerText : '';
        const isRateLimited = bodyText.includes('You are out of free messages') ||
          bodyText.includes('resets at') ||
          bodyText.includes('Usage limit reached') ||
          bodyText.includes('message limit');

        return {
          hasCloudflare,
          hasLoginInput,
          hasPromptInput,
          isRateLimited,
          rateLimitMessage: isRateLimited ? 'Claude message limit or cooldown detected' : undefined
        };
      })()
    `);

    if (!probeResult) {
      return this.status;
    }

    if (probeResult.hasCloudflare) {
      this.setStatus('manual_intervention_required', 'Cloudflare verification required.');
      return 'manual_intervention_required';
    }

    if (probeResult.isRateLimited) {
      this.setStatus('rate_limited', probeResult.rateLimitMessage || 'Claude quota exhausted.');
      return 'rate_limited';
    }

    if (probeResult.hasPromptInput) {
      this.setStatus('ready', 'Authenticated and ready.');
      return 'ready';
    }

    if (probeResult.hasLoginInput) {
      this.setStatus('login_required', 'Sign in required to use Claude.');
      return 'login_required';
    }

    this.setStatus('not_configured', 'Waiting for Claude interface to stabilize...');
    return 'not_configured';
  }

  public async sendPrompt(
    prompt: string
  ): Promise<{ ok: boolean; response?: string; error?: string }> {
    if (this.activeSubmissionPrompt === prompt) {
      return {
        ok: false,
        error: 'A submission for this prompt is already in progress. Please wait for the current turn to complete.'
      };
    }

    if (this.status !== 'ready') {
      const current = await this.checkStatus();
      if (current !== 'ready') {
        return {
          ok: false,
          error: `Claude session is not ready (Status: ${this.status}). ${this.lastMessage || ''}`
        };
      }
    }

    this.activeSubmissionPrompt = prompt;

    try {
      this.setStatus('sending', 'Staging prompt into Claude ProseMirror editor and submitting...');

      // Execute browser-side prompt staging, resilient send click, and observable verification
      const sendScript = buildClaudeSendScript(prompt);
      const submissionResult = await this.evaluate<{
        ok: boolean;
        stage: string;
        signal?: string;
        error?: string;
      }>(sendScript, 18000);

      if (!submissionResult || !submissionResult.ok) {
        // Fallback: Try native trusted Return key event via Electron webContents
        if (this.window && !this.window.isDestroyed()) {
          this.window.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
          this.window.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
        }

        const errorMsg =
          submissionResult?.error ||
          'Prompt inserted into Claude editor. Please click Send in the Claude window.';

        this.setStatus('manual_intervention_required', errorMsg);
        return {
          ok: false,
          error: errorMsg
        };
      }

      this.setStatus('awaiting_response', 'Prompt submitted. Awaiting Claude response...');

      const responseResult = await this.waitForResponse();
      if (responseResult.ok) {
        this.setStatus('ready', 'Response received.');
      } else {
        this.setStatus('error', responseResult.error || 'Response extraction failed.');
      }

      return responseResult;
    } finally {
      this.activeSubmissionPrompt = null;
    }
  }

  private async waitForResponse(maxWaitSeconds = 120): Promise<{ ok: boolean; response?: string; error?: string }> {
    const startTime = Date.now();
    let hasStartedStreaming = false;
    let previousText = '';
    let stableTicks = 0;

    while (Date.now() - startTime < maxWaitSeconds * 1000) {
      await new Promise((r) => setTimeout(r, 1000));

      const pollScript = `
        (() => {
          // Check for active stop generating button or streaming markers
          const stopSelectors = [
            'button[aria-label*="Stop Response" i]',
            'button[aria-label*="Stop response" i]',
            'button[aria-label*="Stop output" i]',
            'button[aria-label*="Stop" i]',
            'button[data-testid="stop-button"]',
            '[data-is-streaming="true"]'
          ];
          const isStreaming = stopSelectors.some((sel) => {
            const el = document.querySelector(sel);
            return !!el && (el.offsetWidth > 0 || el.offsetHeight > 0);
          });

          // Locate latest assistant response bubble using modern Claude DOM selectors
          const bubbleSelectors = [
            '[data-message-author-role="assistant"]',
            '[data-cds="AssistantMessage"]',
            'div[data-testid*="assistant-message"]',
            '.font-claude-response',
            '.font-claude-message',
            'div[data-is-streaming]',
            'div.prose'
          ];

          let lastBubble = null;
          for (const sel of bubbleSelectors) {
            const bubbles = Array.from(document.querySelectorAll(sel));
            if (bubbles.length > 0) {
              lastBubble = bubbles[bubbles.length - 1];
              break;
            }
          }

          let text = '';
          if (lastBubble) {
            const textContainer = lastBubble.querySelector('.standard-markdown, .markdown, [data-perf-reply-text], .prose') || lastBubble;
            text = textContainer.innerText || textContainer.textContent || '';
          }

          // Check for completion action buttons (Copy, Retry, Thumbs up/down)
          const completionSelectors = [
            'button[aria-label*="Copy" i]',
            'button[data-testid="copy-button"]',
            'button[aria-label*="Retry" i]',
            'button[aria-label*="Thumbs" i]'
          ];
          const hasCompletionSignal = completionSelectors.some((sel) => !!document.querySelector(sel));

          return {
            isStreaming,
            hasCompletionSignal,
            hasContent: text.trim().length > 0,
            text: text.trim()
          };
        })()
      `;

      const poll = await this.evaluate<{
        isStreaming: boolean;
        hasCompletionSignal: boolean;
        hasContent: boolean;
        text: string;
      }>(pollScript);
      if (!poll) continue;

      if (poll.isStreaming || poll.hasContent) {
        hasStartedStreaming = true;
      }

      if (poll.hasContent && poll.text === previousText) {
        stableTicks++;
      } else {
        stableTicks = 0;
        previousText = poll.text;
      }

      // Condition 1: Streaming has ended and completion action button is present
      if (hasStartedStreaming && !poll.isStreaming && poll.hasCompletionSignal && poll.hasContent) {
        return { ok: true, response: poll.text };
      }

      // Condition 2: Streaming ended and content has stabilized for >= 2 seconds
      if (hasStartedStreaming && !poll.isStreaming && stableTicks >= 2 && poll.hasContent) {
        return { ok: true, response: poll.text };
      }

      // Condition 3: Fast finish - substantial response (> 50 chars) and either completion signal or stable text
      if (!poll.isStreaming && (poll.hasCompletionSignal || stableTicks >= 2) && poll.text.length > 50) {
        return { ok: true, response: poll.text };
      }
    }

    return {
      ok: false,
      error: `Claude response timed out after ${maxWaitSeconds} seconds.`
    };
  }
}
