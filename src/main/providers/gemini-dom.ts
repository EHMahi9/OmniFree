import type { ProviderStatusType } from '../../shared/types';

/**
 * Normalizes text by trimming whitespace, normalizing line endings,
 * and stripping zero-width or non-breaking spaces.
 */
export function normalizeText(value: unknown): string {
  return String(value ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u00a0/g, ' ')
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/[\t\f\v ]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
}

/**
 * Checks whether a DOM element is visible and interactive.
 */
export function isElementVisible(el: any): boolean {
  if (!el) return false;
  if (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true') {
    return false;
  }
  if (typeof el.visible === 'boolean') {
    return el.visible;
  }
  if (typeof el.getClientRects === 'function') {
    const rects = el.getClientRects();
    if (rects && rects.length > 0) return true;
  }
  return Boolean(el.offsetWidth || el.offsetHeight);
}

/**
 * Locates the active Google Gemini message composer element.
 */
export function findComposerElement(root: any): any {
  if (!root || typeof root.querySelectorAll !== 'function') return null;

  const selectors = [
    'rich-textarea div[contenteditable="true"]',
    'div.ql-editor[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    'rich-textarea [contenteditable="true"]',
    'div[contenteditable="true"]',
    'textarea[aria-label*="prompt" i]',
    'textarea'
  ];

  for (const selector of selectors) {
    const candidates = Array.from(root.querySelectorAll(selector)).filter((el: any) => {
      if (!isElementVisible(el)) return false;
      return true;
    });

    if (candidates.length > 0) {
      return candidates[candidates.length - 1];
    }
  }

  return null;
}

/**
 * Reads text from a Gemini composer element.
 */
export function readComposerText(el: any): string {
  if (!el) return '';
  if (el.matches && el.matches('textarea, input')) {
    return String(el.value || '');
  }
  if (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT') {
    return String(el.value || '');
  }
  return String(el.innerText || el.textContent || '');
}

export interface SendButtonMatch {
  button: any;
  selector: string;
  disabled: boolean;
}

/**
 * Identifies the enabled or candidate Send submit button for Gemini.
 */
export function findSendButtonElement(root: any, composer?: any): SendButtonMatch | null {
  if (!root || typeof root.querySelectorAll !== 'function') return null;

  const container = composer && typeof composer.closest === 'function'
    ? composer.closest('.input-area-container, rich-textarea, form, .input-wrapper, .chat-window')
    : null;
  const searchRoots = container ? [container, root] : [root];

  const candidateSelectors = [
    'button.send-button',
    'button[aria-label*="Send message" i]',
    'button[aria-label*="Send prompt" i]',
    'button[aria-label*="Send" i]',
    'button[aria-label*="전송"]',
    'button[data-mat-icon-name="send"]',
    '.send-button-container button',
    'button mat-icon[data-mat-icon-name="send"]',
    '.action-wrapper button[aria-label]',
    '.input-area-container button.send',
    'button.send',
    'button[type="submit"]'
  ];

  const seen = new Set();
  const allCandidates: SendButtonMatch[] = [];

  for (const searchRoot of searchRoots) {
    if (!searchRoot || typeof searchRoot.querySelectorAll !== 'function') continue;

    for (const sel of candidateSelectors) {
      const elements = Array.from(searchRoot.querySelectorAll(sel));
      for (const el of elements as any[]) {
        if (seen.has(el)) continue;
        seen.add(el);

        if (!isElementVisible(el)) continue;

        const disabled = Boolean(
          el.disabled ||
          el.getAttribute?.('aria-disabled') === 'true' ||
          el.hasAttribute?.('disabled')
        );
        allCandidates.push({ button: el, selector: sel, disabled });
      }
    }
  }

  // Look for any button containing send mat-icon or svg
  for (const searchRoot of searchRoots) {
    if (!searchRoot || typeof searchRoot.querySelectorAll !== 'function') continue;
    const buttons = Array.from(searchRoot.querySelectorAll('button'));
    for (const btn of buttons as any[]) {
      if (seen.has(btn) || !isElementVisible(btn)) continue;
      seen.add(btn);

      const hasSendIcon = Boolean(
        btn.querySelector?.('mat-icon[data-mat-icon-name="send"]') ||
        btn.querySelector?.('svg path[d*="M2.01 21L23 12 2.01 3"]') ||
        btn.querySelector?.('svg[data-icon="send"]')
      );
      const ariaLabel = String(btn.getAttribute?.('aria-label') || '').toLowerCase();

      if (hasSendIcon || ariaLabel.includes('send') || ariaLabel.includes('prompt')) {
        const disabled = Boolean(
          btn.disabled ||
          btn.getAttribute?.('aria-disabled') === 'true' ||
          btn.hasAttribute?.('disabled')
        );
        allCandidates.push({ button: btn, selector: 'send-icon-button', disabled });
      }
    }
  }

  const enabledMatch = allCandidates.find((c) => !c.disabled);
  if (enabledMatch) return enabledMatch;

  if (allCandidates.length > 0) {
    return allCandidates[0];
  }

  return null;
}

export interface SubmissionEvidenceResult {
  confirmed: boolean;
  signal: string;
}

/**
 * Checks observable evidence in the DOM confirming Gemini prompt submission.
 */
export function checkSubmissionEvidenceDOM(
  root: any,
  initialUserCount: number,
  promptPrefix: string
): SubmissionEvidenceResult {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return { confirmed: false, signal: 'invalid_root' };
  }

  // 1. Check user query elements
  const userSelectors = [
    'user-query',
    'div[class*="user-query"]',
    '.query-text',
    'div.user-speech-bubble',
    '.user-prompt',
    '[data-test-id="user-query"]'
  ];

  let userCount = 0;
  let lastUserText = '';

  for (const sel of userSelectors) {
    const found = Array.from(root.querySelectorAll(sel)).filter(isElementVisible);
    if (found.length > 0) {
      userCount = found.length;
      const last = found[found.length - 1] as any;
      lastUserText = normalizeText(last.innerText || last.textContent);
      break;
    }
  }

  if (userCount > initialUserCount) {
    return { confirmed: true, signal: 'user_message_count_increased' };
  }

  if (promptPrefix && lastUserText && lastUserText.includes(normalizeText(promptPrefix))) {
    return { confirmed: true, signal: 'user_message_matched_content' };
  }

  // 2. Check stop response button or progress bar (active generation)
  const stopSelectors = [
    'button[aria-label*="Stop response" i]',
    'button[aria-label*="Stop" i]',
    'button.stop-button',
    'mat-icon[data-mat-icon-name="stop"]',
    'loading-spinner',
    '.sparkle-spinner',
    'mat-progress-bar'
  ];

  for (const sel of stopSelectors) {
    const stopEl = root.querySelector?.(sel);
    if (stopEl && isElementVisible(stopEl)) {
      return { confirmed: true, signal: 'stop_or_loading_indicator_visible' };
    }
  }

  // 3. Check model response elements
  const assistantSelectors = [
    'model-response',
    'div[class*="model-response"]',
    'message-content',
    '.response-container-content'
  ];

  for (const sel of assistantSelectors) {
    const assistantNodes = Array.from(root.querySelectorAll(sel)).filter(isElementVisible);
    if (assistantNodes.length > 0) {
      const lastAssistant = assistantNodes[assistantNodes.length - 1] as any;
      const text = normalizeText(lastAssistant.innerText || lastAssistant.textContent);
      if (text.length > 0) {
        return { confirmed: true, signal: 'model_response_active' };
      }
    }
  }

  return { confirmed: false, signal: 'none' };
}

export interface ProbeStatusResult {
  status: ProviderStatusType;
  message: string;
  hasPromptInput: boolean;
  hasLoginButton: boolean;
  hasAuthShell: boolean;
  isRateLimited: boolean;
}

/**
 * Probes the DOM and URL to determine Gemini session readiness.
 */
export function probeGeminiStatusDOM(root: any, currentUrl = ''): ProbeStatusResult {
  if (currentUrl.includes('accounts.google.com')) {
    if (currentUrl.includes('/challenge') || currentUrl.includes('/rejected')) {
      return {
        status: 'manual_intervention_required',
        message: 'Google identity challenge or verification required.',
        hasPromptInput: false,
        hasLoginButton: true,
        hasAuthShell: false,
        isRateLimited: false,
      };
    }
    return {
      status: 'login_required',
      message: 'Google sign in required. Click Show/Login to authenticate.',
      hasPromptInput: false,
      hasLoginButton: true,
      hasAuthShell: false,
      isRateLimited: false,
    };
  }

  if (!root || typeof root.querySelectorAll !== 'function') {
    return {
      status: 'not_configured',
      message: 'Document not loaded.',
      hasPromptInput: false,
      hasLoginButton: false,
      hasAuthShell: false,
      isRateLimited: false,
    };
  }

  // Rate Limit / Quota Detection
  const bodyText = root.body ? String(root.body.innerText || root.body.textContent || '') : '';
  const isRateLimited =
    bodyText.includes('You have reached your limit') ||
    bodyText.includes('temporarily unavailable') ||
    bodyText.includes('quota exceeded');

  if (isRateLimited) {
    return {
      status: 'rate_limited',
      message: 'Gemini quota or rate limit active.',
      hasPromptInput: false,
      hasLoginButton: false,
      hasAuthShell: true,
      isRateLimited: true,
    };
  }

  // Prompt Input Detection
  const composer = findComposerElement(root);
  const hasPromptInput = Boolean(composer);

  if (hasPromptInput) {
    return {
      status: 'ready',
      message: 'Composer and submission controls verified ready.',
      hasPromptInput: true,
      hasLoginButton: false,
      hasAuthShell: true,
      isRateLimited: false,
    };
  }

  // Sign in Button Detection
  const loginSelectors = [
    'a[href*="accounts.google.com"]',
    'button[aria-label*="Sign in" i]',
    'a[data-g-action="sign in"]',
    '.sign-in-button'
  ];
  const hasLoginButton = loginSelectors.some((sel) => {
    const el = root.querySelector?.(sel);
    return el && isElementVisible(el);
  });

  if (hasLoginButton) {
    return {
      status: 'login_required',
      message: 'Google sign in required to use Gemini.',
      hasPromptInput: false,
      hasLoginButton: true,
      hasAuthShell: false,
      isRateLimited: false,
    };
  }

  // Authenticated Shell Detection
  const authShellSelectors = [
    'a[href*="accounts.google.com/SignOutOptions"]',
    'img[alt*="Google Account"]',
    '.gb_d',
    '.gb_A',
    'chat-window'
  ];
  const hasAuthShell = authShellSelectors.some((sel) => {
    const el = root.querySelector?.(sel);
    return el && isElementVisible(el);
  });

  if (hasAuthShell) {
    return {
      status: 'authenticated',
      message: 'Session authenticated; waiting for composer and submission controls to become interactive.',
      hasPromptInput: false,
      hasLoginButton: false,
      hasAuthShell: true,
      isRateLimited: false,
    };
  }

  return {
    status: 'not_configured',
    message: 'Waiting for Gemini interface to stabilize...',
    hasPromptInput: false,
    hasLoginButton: false,
    hasAuthShell: false,
    isRateLimited: false,
  };
}

/**
 * Builds client-side script to stage prompt into Gemini composer and submit.
 */
export function buildGeminiSendScript(prompt: string): string {
  const promptJson = JSON.stringify(prompt);

  return `
    (async () => {
      const visible = (el) => !!el && !!(el.offsetWidth || el.offsetHeight || (el.getClientRects && el.getClientRects().length));

      const normalize = (val) => String(val || '')
        .replace(/\\r\\n?/g, '\\n')
        .replace(/\\u00a0/g, ' ')
        .replace(/[\\u200B-\\u200D\\uFEFF]/g, '')
        .replace(/[\\t\\f\\v ]+/g, ' ')
        .replace(/ *\\n */g, '\\n')
        .replace(/\\n{2,}/g, '\\n')
        .trim();

      // 1. Establish baseline
      const userSelectors = ['user-query', 'div[class*="user-query"]', '.query-text', 'div.user-speech-bubble', '.user-prompt'];
      let initialUserCount = 0;
      for (const sel of userSelectors) {
        const found = Array.from(document.querySelectorAll(sel)).filter(visible);
        if (found.length > 0) {
          initialUserCount = found.length;
          break;
        }
      }

      // 2. Locate active composer
      const composerSelectors = [
        'rich-textarea div[contenteditable="true"]',
        'div.ql-editor[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'rich-textarea [contenteditable="true"]',
        'div[contenteditable="true"]',
        'textarea'
      ];

      let composer = null;
      for (const sel of composerSelectors) {
        const candidates = Array.from(document.querySelectorAll(sel)).filter(visible);
        if (candidates.length > 0) {
          composer = candidates[candidates.length - 1];
          break;
        }
      }

      if (!composer) {
        return { ok: false, stage: 'find_composer', error: 'Gemini message composer not found.' };
      }

      // 3. Stage the prompt into composer
      composer.focus();
      const promptText = ${promptJson};

      let staged = false;
      try {
        const transfer = new DataTransfer();
        transfer.setData('text/plain', promptText);
        transfer.setData('text/html', promptText.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\\r\\n|\\r|\\n/g, '<br>'));
        const pasteEvent = new ClipboardEvent('paste', {
          clipboardData: transfer,
          bubbles: true,
          cancelable: true,
          composed: true
        });
        composer.dispatchEvent(pasteEvent);
        staged = true;
      } catch (e) {
        staged = false;
      }

      if (!staged || !composer.innerText || composer.innerText.trim().length === 0) {
        // Quill Delta / paragraph structure fallback
        composer.replaceChildren();
        const lines = promptText.split('\\n');
        const fragment = document.createDocumentFragment();
        for (const line of lines) {
          const p = document.createElement('p');
          p.textContent = line || '\\u00A0';
          fragment.appendChild(p);
        }
        composer.appendChild(fragment);
        composer.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        composer.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: promptText }));
      }

      await new Promise((r) => setTimeout(r, 300));

      // 4. Locate send button with bounded retry
      const findSendBtn = () => {
        const sendSelectors = [
          'button.send-button',
          'button[aria-label*="Send message" i]',
          'button[aria-label*="Send prompt" i]',
          'button[aria-label*="Send" i]',
          'button[aria-label*="전송"]',
          'button[data-mat-icon-name="send"]',
          '.send-button-container button',
          'button mat-icon[data-mat-icon-name="send"]',
          '.action-wrapper button[aria-label]',
          '.input-area-container button.send'
        ];

        for (const sel of sendSelectors) {
          const btn = document.querySelector(sel);
          if (btn && visible(btn)) {
            const isDisabled = btn.hasAttribute('disabled') || btn.getAttribute('aria-disabled') === 'true' || btn.disabled;
            if (!isDisabled) return btn;
          }
        }
        return null;
      };

      let targetBtn = findSendBtn();
      if (!targetBtn) {
        for (let i = 0; i < 10; i++) {
          await new Promise((r) => setTimeout(r, 150));
          targetBtn = findSendBtn();
          if (targetBtn) break;
        }
      }

      if (!targetBtn) {
        // Fallback: check if any send button exists even if currently disabled
        const anyBtn = document.querySelector('button.send-button, button[aria-label*="Send" i], button[data-mat-icon-name="send"]');
        if (anyBtn) {
          anyBtn.click();
        } else {
          return { ok: false, stage: 'find_send_button', error: 'Gemini send button not found or remained disabled.' };
        }
      } else {
        targetBtn.click();
      }

      // 5. Observable submission confirmation
      const prefix = promptText.slice(0, 40);
      let confirmed = false;
      let confirmSignal = 'none';

      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 200));

        // Check if user query appeared
        for (const sel of userSelectors) {
          const found = Array.from(document.querySelectorAll(sel)).filter(visible);
          if (found.length > initialUserCount) {
            confirmed = true;
            confirmSignal = 'user_message_count_increased';
            break;
          }
          if (found.length > 0) {
            const last = found[found.length - 1];
            if (normalize(last.innerText || last.textContent).includes(normalize(prefix))) {
              confirmed = true;
              confirmSignal = 'user_message_matched_content';
              break;
            }
          }
        }

        if (confirmed) break;

        // Check if stop response / spinner appeared
        const stopBtn = document.querySelector('button[aria-label*="Stop" i], loading-spinner, mat-progress-bar, .sparkle-spinner');
        if (stopBtn && visible(stopBtn)) {
          confirmed = true;
          confirmSignal = 'stop_or_loading_indicator_visible';
          break;
        }

        // Check if composer cleared
        const currentComposerText = (composer.innerText || composer.textContent || '').trim();
        if (currentComposerText.length === 0 && (composer.children.length === 0 || composer.innerHTML === '<p><br></p>')) {
          confirmed = true;
          confirmSignal = 'composer_cleared';
          break;
        }
      }

      return {
        ok: confirmed,
        stage: 'submission_confirmed',
        signal: confirmSignal,
        error: confirmed ? undefined : 'Gemini prompt submission could not be verified by observable signals.'
      };
    })()
  `;
}
