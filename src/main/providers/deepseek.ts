import { BaseProviderAdapter } from './base';
import type { ProviderId, ProviderStatusType } from '../../shared/types';
import { buildDeepSeekSendScript } from './deepseek-dom';

export class DeepSeekAdapter extends BaseProviderAdapter {
  public readonly id: ProviderId = 'deepseek';
  public readonly name = 'DeepSeek (Code Spec)';
  public readonly loginUrl = 'https://chat.deepseek.com';
  public readonly quotaProtected = false;

  private activeSubmissionPrompt: string | null = null;

  public async checkStatus(): Promise<ProviderStatusType> {
    if (!this.window || this.window.isDestroyed()) {
      await this.initialize();
    }
    if (!this.window || this.window.isDestroyed()) {
      return this.status;
    }

    const probeResult = await this.evaluate<{
      hasVerification: boolean;
      hasLoginModal: boolean;
      hasPromptInput: boolean;
      hasAuthShell: boolean;
      isRateLimited: boolean;
      rateLimitMessage?: string;
    }>(`
      (() => {
        // 1. CAPTCHA / Security Verification Detection
        const secSelectors = [
          'div[class*="geetest"]',
          'iframe[src*="geetest"]',
          '#challenge-stage',
          'iframe[src*="turnstile"]',
          'iframe[src*="cloudflare"]'
        ];
        const hasVerification = secSelectors.some(sel => !!document.querySelector(sel));

        // 2. Login Modal or Sign-in Prompts Detection
        const loginSelectors = [
          'div[class*="login-dialog"]',
          'div[class*="loginModal"]',
          'button[class*="login-btn"]',
          'a[href*="/login"]',
          'a[href*="/sign-in"]'
        ];
        const hasLoginModal = loginSelectors.some(sel => {
          const el = document.querySelector(sel);
          return el && (el.offsetWidth > 0 || el.offsetHeight > 0);
        });

        // 3. Prompt Input Detection
        const inputSelectors = [
          '#chat-input',
          'textarea[placeholder*="DeepSeek" i]',
          'textarea[placeholder*="Message" i]',
          'textarea[class*="chat-input"]',
          'div[class*="input-box"] textarea',
          'textarea'
        ];
        const hasPromptInput = inputSelectors.some(sel => {
          const el = document.querySelector(sel);
          return el && (el.offsetWidth > 0 || el.offsetHeight > 0);
        });

        // 4. Authenticated DeepSeek Shell Detection
        const authShellSelectors = [
          'div[class*="user-profile"]',
          'div[class*="avatar"]',
          'div[class*="sidebar"]'
        ];
        const hasAuthShell = authShellSelectors.some(sel => {
          const el = document.querySelector(sel);
          return el && (el.offsetWidth > 0 || el.offsetHeight > 0);
        });

        // 5. Rate Limit / Server Busy Detection
        const bodyText = document.body ? document.body.innerText : '';
        const isRateLimited = bodyText.includes('server is busy') ||
          bodyText.includes('Too many requests') ||
          bodyText.includes('rate limit exceeded');

        return {
          hasVerification,
          hasLoginModal,
          hasPromptInput,
          hasAuthShell,
          isRateLimited,
          rateLimitMessage: isRateLimited ? 'DeepSeek server busy / rate limit detected' : undefined
        };
      })()
    `);

    if (!probeResult) {
      return this.status;
    }

    if (probeResult.hasVerification) {
      this.setStatus('manual_intervention_required', 'Security challenge or CAPTCHA required.');
      return 'manual_intervention_required';
    }

    if (probeResult.isRateLimited) {
      this.setStatus('rate_limited', probeResult.rateLimitMessage || 'Rate limit active.');
      return 'rate_limited';
    }

    if (probeResult.hasPromptInput) {
      this.setStatus('ready', 'Composer and submission controls verified ready.');
      return 'ready';
    }

    if (probeResult.hasLoginModal) {
      this.setStatus('login_required', 'DeepSeek login required. Click Show/Login to sign in.');
      return 'login_required';
    }

    if (probeResult.hasAuthShell) {
      this.setStatus('authenticated', 'Session authenticated; waiting for composer and submission controls to become interactive.');
      return 'authenticated';
    }

    this.setStatus('not_configured', 'Waiting for DeepSeek interface to stabilize...');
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
          error: `DeepSeek session is not ready (Status: ${this.status.toUpperCase()}). ${this.lastMessage || ''}`
        };
      }
    }

    this.activeSubmissionPrompt = prompt;

    try {
      this.setStatus('sending', 'Staging prompt into DeepSeek textarea and submitting...');

      // Execute browser-side prompt staging, resilient send click, and observable verification
      const sendScript = buildDeepSeekSendScript(prompt);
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
          'Prompt inserted into DeepSeek textarea. Please click Send in the DeepSeek window.';

        this.setStatus('manual_intervention_required', errorMsg);
        return {
          ok: false,
          error: errorMsg
        };
      }

      this.setStatus('awaiting_response', 'Prompt submitted. Awaiting DeepSeek response...');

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
          // Check for active stop generating button
          const stopSelectors = [
            'div[class*="stop-button"]',
            'div[class*="stop-btn"]',
            'button[aria-label*="Stop" i]',
            'div[role="button"][class*="stop"]',
            '[data-testid="stop-button"]'
          ];
          const isStreaming = stopSelectors.some((sel) => {
            const el = document.querySelector(sel);
            return !!el && (el.offsetWidth > 0 || el.offsetHeight > 0);
          });

          // Locate latest assistant message bubble (.ds-markdown)
          const bubbleSelectors = [
            '.ds-markdown',
            'div[class*="message-content"]',
            'div[class*="ds-message"]',
            'div[class*="chat-message"]'
          ];

          let lastBubble = null;
          for (const sel of bubbleSelectors) {
            const nodes = Array.from(document.querySelectorAll(sel));
            if (nodes.length > 0) {
              lastBubble = nodes[nodes.length - 1];
              break;
            }
          }

          let text = '';
          if (lastBubble) {
            text = lastBubble.innerText || lastBubble.textContent || '';
          }

          // Check for completion action buttons in DeepSeek
          const completionSelectors = [
            'div[class*="copy"]',
            'button[class*="copy"]',
            'button[aria-label*="Copy" i]',
            'svg[class*="copy"]'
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
      error: `DeepSeek response timed out after ${maxWaitSeconds} seconds.`
    };
  }
}
