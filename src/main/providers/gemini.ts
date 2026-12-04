import { BaseProviderAdapter } from './base';
import type { ProviderId, ProviderStatusType } from '../../shared/types';
import { buildGeminiSendScript } from './gemini-dom';

export class GeminiAdapter extends BaseProviderAdapter {
  public readonly id: ProviderId = 'gemini';
  public readonly name = 'Gemini (Feasibility)';
  public readonly loginUrl = 'https://gemini.google.com';
  public readonly quotaProtected = false;

  private activeSubmissionPrompt: string | null = null;

  public async checkStatus(): Promise<ProviderStatusType> {
    if (!this.window || this.window.isDestroyed()) {
      await this.initialize();
    }
    if (!this.window || this.window.isDestroyed()) {
      return this.status;
    }

    const currentUrl = this.window.webContents.getURL();

    // Check if redirected to Google sign-in accounts domain
    if (currentUrl.includes('accounts.google.com')) {
      if (currentUrl.includes('/challenge') || currentUrl.includes('/rejected')) {
        this.setStatus('manual_intervention_required', 'Google identity challenge or verification required.');
        return 'manual_intervention_required';
      }
      this.setStatus('login_required', 'Google sign-in required. Click Show/Login to authenticate.');
      return 'login_required';
    }

    const probeResult = await this.evaluate<{
      hasLoginButton: boolean;
      hasPromptInput: boolean;
      hasAuthShell: boolean;
      isRateLimited: boolean;
      rateLimitMessage?: string;
    }>(`
      (() => {
        // 1. Sign-In Detection on gemini.google.com landing
        const loginSelectors = [
          'a[href*="accounts.google.com"]',
          'button[aria-label*="Sign in" i]',
          'a[data-g-action="sign in"]',
          '.sign-in-button'
        ];
        const hasLoginButton = loginSelectors.some(sel => !!document.querySelector(sel));

        // 2. Prompt Input Detection in authenticated Gemini interface
        const inputSelectors = [
          'rich-textarea div[contenteditable="true"]',
          'div[contenteditable="true"][role="textbox"]',
          'div.ql-editor[contenteditable="true"]',
          'textarea[aria-label*="prompt" i]',
          'textarea'
        ];
        const hasPromptInput = inputSelectors.some(sel => {
          const el = document.querySelector(sel);
          return el && (el.offsetWidth > 0 || el.offsetHeight > 0);
        });

        // 3. Authenticated Google Shell Detection
        const authShellSelectors = [
          'a[href*="accounts.google.com/SignOutOptions"]',
          'img[alt*="Google Account"]',
          '.gb_d',
          '.gb_A',
          'chat-window'
        ];
        const hasAuthShell = authShellSelectors.some(sel => {
          const el = document.querySelector(sel);
          return el && (el.offsetWidth > 0 || el.offsetHeight > 0);
        });

        // 4. Rate Limit / Quota Detection
        const bodyText = document.body ? document.body.innerText : '';
        const isRateLimited = bodyText.includes('You have reached your limit') ||
          bodyText.includes('temporarily unavailable') ||
          bodyText.includes('quota exceeded');

        return {
          hasLoginButton,
          hasPromptInput,
          hasAuthShell,
          isRateLimited,
          rateLimitMessage: isRateLimited ? 'Gemini quota or rate limit detected' : undefined
        };
      })()
    `);

    if (!probeResult) {
      return this.status;
    }

    if (probeResult.isRateLimited) {
      this.setStatus('rate_limited', probeResult.rateLimitMessage || 'Rate limit active.');
      return 'rate_limited';
    }

    if (probeResult.hasPromptInput) {
      this.setStatus('ready', 'Composer and submission controls verified ready.');
      return 'ready';
    }

    if (probeResult.hasLoginButton) {
      this.setStatus('login_required', 'Google sign in required to use Gemini.');
      return 'login_required';
    }

    if (probeResult.hasAuthShell) {
      this.setStatus('authenticated', 'Session authenticated; waiting for composer and submission controls to become interactive.');
      return 'authenticated';
    }

    this.setStatus('not_configured', 'Waiting for Gemini interface to stabilize...');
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
          error: `Gemini session is not ready (Status: ${this.status.toUpperCase()}). ${this.lastMessage || ''}`
        };
      }
    }

    this.activeSubmissionPrompt = prompt;

    try {
      this.setStatus('sending', 'Staging prompt into Gemini composer and submitting...');

      // Execute browser-side prompt staging, resilient send click, and observable verification
      const sendScript = buildGeminiSendScript(prompt);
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
          'Prompt inserted into Gemini composer. Please click Send in the Gemini window.';

        this.setStatus('manual_intervention_required', errorMsg);
        return {
          ok: false,
          error: errorMsg
        };
      }

      this.setStatus('awaiting_response', 'Prompt submitted. Awaiting Gemini response...');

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
          // Check for active stop button or loading indicators
          const stopSelectors = [
            'button[aria-label*="Stop response" i]',
            'button[aria-label*="Stop" i]',
            'button.stop-button',
            'mat-progress-bar',
            '.thinking-indicator',
            '[data-test-id="response-loading"]',
            '.response-streaming'
          ];
          const isStreaming = stopSelectors.some((sel) => {
            const el = document.querySelector(sel);
            return !!el && (el.offsetWidth > 0 || el.offsetHeight > 0);
          });

          // Locate latest model response bubble
          const bubbleSelectors = [
            'model-response .markdown',
            '.model-response-text .markdown',
            '.model-response-text',
            'model-response message-content',
            'message-content',
            '.response-content .markdown',
            '[data-test-id="model-response"]',
            'model-response'
          ];

          let lastResponse = null;
          for (const sel of bubbleSelectors) {
            const nodes = Array.from(document.querySelectorAll(sel));
            if (nodes.length > 0) {
              lastResponse = nodes[nodes.length - 1];
              break;
            }
          }

          let text = '';
          if (lastResponse) {
            const markdownEl = lastResponse.querySelector('.markdown') || lastResponse;
            text = markdownEl.innerText || markdownEl.textContent || '';
          }

          // Check for completion action buttons in Gemini (copy, thumbs up/down, share)
          const completionSelectors = [
            'button[data-test-id="copy-button"]',
            'button[aria-label*="Copy" i]',
            'mat-icon[data-mat-icon-name="content_copy"]',
            'button[aria-label*="Good response" i]',
            'button[aria-label*="Thumb" i]'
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

      // Condition 1: Streaming finished and completion signal present
      if (hasStartedStreaming && !poll.isStreaming && poll.hasCompletionSignal && poll.hasContent) {
        return { ok: true, response: poll.text };
      }

      // Condition 2: Streaming finished and text has stabilized for >= 2 seconds
      if (hasStartedStreaming && !poll.isStreaming && stableTicks >= 2 && poll.hasContent) {
        return { ok: true, response: poll.text };
      }

      // Condition 3: Fast finish - substantial response (> 50 chars) and stable/completed
      if (!poll.isStreaming && (poll.hasCompletionSignal || stableTicks >= 2) && poll.text.length > 50) {
        return { ok: true, response: poll.text };
      }
    }

    return {
      ok: false,
      error: `Gemini response timed out after ${maxWaitSeconds} seconds.`
    };
  }
}
