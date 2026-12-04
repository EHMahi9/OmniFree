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
 * Locates the active DeepSeek message composer textarea.
 */
export function findComposerElement(root: any): any {
  if (!root || typeof root.querySelectorAll !== 'function') return null;

  const selectors = [
    '#chat-input',
    'textarea[placeholder*="DeepSeek" i]',
    'textarea[placeholder*="Message" i]',
    'textarea[class*="chat-input"]',
    'div[class*="input-box"] textarea',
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
 * Reads text from a DeepSeek composer element.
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
 * Identifies the enabled or candidate Send submit button for DeepSeek.
 */
export function findSendButtonElement(root: any, composer?: any): SendButtonMatch | null {
  if (!root || typeof root.querySelectorAll !== 'function') return null;

  const container = composer && typeof composer.closest === 'function'
    ? composer.closest('div[class*="input-box"], div[class*="chat-input"], form')
    : null;
  const searchRoots = container ? [container, root] : [root];

  const candidateSelectors = [
    'div[class*="send-btn"]',
    'div[class*="send-button"]',
    'div[role="button"][class*="send"]',
    'button[aria-label*="Send" i]',
    'button[aria-label*="发送"]',
    'button[class*="send"]',
    '#chat-input ~ div[role="button"]',
    'div[class*="input-box"] div[role="button"]',
    '.ds-icon-button'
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
          el.classList?.contains?.('disabled') ||
          (typeof el.className === 'string' && el.className.includes('disabled'))
        );
        allCandidates.push({ button: el, selector: sel, disabled });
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
 * Checks observable evidence in the DOM confirming DeepSeek prompt submission.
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
    'div[class*="chat-message-user"]',
    'div[class*="fbb737a4"]',
    '.ds-markdown--user',
    'div[data-role="user"]',
    'div[class*="user-message"]'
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

  // 2. Check stop generation button
  const stopSelectors = [
    'div[class*="stop"]',
    'div[role="button"][aria-label*="Stop" i]',
    'button[aria-label*="Stop" i]',
    'div[class*="stop-btn"]',
    '.ds-stop-button'
  ];

  for (const sel of stopSelectors) {
    const stopEl = root.querySelector?.(sel);
    if (stopEl && isElementVisible(stopEl)) {
      return { confirmed: true, signal: 'stop_button_visible' };
    }
  }

  // 3. Check assistant response elements
  const assistantSelectors = [
    'div[class*="chat-message-assistant"]',
    '.ds-markdown',
    'div[data-role="assistant"]'
  ];

  for (const sel of assistantSelectors) {
    const assistantNodes = Array.from(root.querySelectorAll(sel)).filter(isElementVisible);
    if (assistantNodes.length > 0) {
      const lastAssistant = assistantNodes[assistantNodes.length - 1] as any;
      const text = normalizeText(lastAssistant.innerText || lastAssistant.textContent);
      if (text.length > 0) {
        return { confirmed: true, signal: 'assistant_response_active' };
      }
    }
  }

  return { confirmed: false, signal: 'none' };
}

export interface ProbeStatusResult {
  status: ProviderStatusType;
  message: string;
  hasVerification: boolean;
  hasLoginModal: boolean;
  hasPromptInput: boolean;
  hasAuthShell: boolean;
  isRateLimited: boolean;
}

/**
 * Probes the DOM and URL to determine DeepSeek session readiness.
 */
export function probeDeepSeekStatusDOM(root: any, currentUrl = ''): ProbeStatusResult {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return {
      status: 'not_configured',
      message: 'Document not loaded.',
      hasVerification: false,
      hasLoginModal: false,
      hasPromptInput: false,
      hasAuthShell: false,
      isRateLimited: false,
    };
  }

  // 1. CAPTCHA / Security Verification Detection
  const secSelectors = [
    'div[class*="geetest"]',
    'iframe[src*="geetest"]',
    '#challenge-stage',
    'iframe[src*="turnstile"]',
    'iframe[src*="cloudflare"]'
  ];
  const hasVerification = secSelectors.some((sel) => !!root.querySelector?.(sel));
  if (hasVerification) {
    return {
      status: 'manual_intervention_required',
      message: 'Security challenge or CAPTCHA required. Please open DeepSeek window to solve.',
      hasVerification: true,
      hasLoginModal: false,
      hasPromptInput: false,
      hasAuthShell: false,
      isRateLimited: false,
    };
  }

  // 2. Rate Limit / Server Busy Detection
  const bodyText = root.body ? String(root.body.innerText || root.body.textContent || '') : '';
  const isRateLimited =
    bodyText.includes('server is busy') ||
    bodyText.includes('Too many requests') ||
    bodyText.includes('rate limit exceeded');

  if (isRateLimited) {
    return {
      status: 'rate_limited',
      message: 'DeepSeek server busy / rate limit detected.',
      hasVerification: false,
      hasLoginModal: false,
      hasPromptInput: false,
      hasAuthShell: true,
      isRateLimited: true,
    };
  }

  // 3. Prompt Input Detection
  const composer = findComposerElement(root);
  const hasPromptInput = Boolean(composer);

  if (hasPromptInput) {
    return {
      status: 'ready',
      message: 'Composer and submission controls verified ready.',
      hasVerification: false,
      hasLoginModal: false,
      hasPromptInput: true,
      hasAuthShell: true,
      isRateLimited: false,
    };
  }

  // 4. Login Modal / Sign In Prompts Detection
  const loginSelectors = [
    'div[class*="login-dialog"]',
    'div[class*="loginModal"]',
    'button[class*="login-btn"]',
    'a[href*="/login"]',
    'a[href*="/sign-in"]'
  ];
  const hasLoginModal = loginSelectors.some((sel) => {
    const el = root.querySelector?.(sel);
    return el && isElementVisible(el);
  });

  if (hasLoginModal) {
    return {
      status: 'login_required',
      message: 'DeepSeek login required. Click Show/Login to sign in.',
      hasVerification: false,
      hasLoginModal: true,
      hasPromptInput: false,
      hasAuthShell: false,
      isRateLimited: false,
    };
  }

  // 5. Authenticated DeepSeek Shell Detection
  const authShellSelectors = [
    'div[class*="user-profile"]',
    'div[class*="avatar"]',
    'div[class*="sidebar"]'
  ];
  const hasAuthShell = authShellSelectors.some((sel) => {
    const el = root.querySelector?.(sel);
    return el && isElementVisible(el);
  });

  if (hasAuthShell) {
    return {
      status: 'authenticated',
      message: 'Session authenticated; waiting for composer and submission controls to become interactive.',
      hasVerification: false,
      hasLoginModal: false,
      hasPromptInput: false,
      hasAuthShell: true,
      isRateLimited: false,
    };
  }

  return {
    status: 'not_configured',
    message: 'Waiting for DeepSeek interface to stabilize...',
    hasVerification: false,
    hasLoginModal: false,
    hasPromptInput: false,
    hasAuthShell: false,
    isRateLimited: false,
  };
}

/**
 * Builds client-side script to stage prompt into DeepSeek textarea and submit.
 */
export function buildDeepSeekSendScript(prompt: string): string {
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
      const userSelectors = ['div[class*="chat-message-user"]', 'div[class*="fbb737a4"]', '.ds-markdown--user', 'div[data-role="user"]'];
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
        '#chat-input',
        'textarea[placeholder*="DeepSeek" i]',
        'textarea[placeholder*="Message" i]',
        'textarea[class*="chat-input"]',
        'div[class*="input-box"] textarea',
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
        return { ok: false, stage: 'find_composer', error: 'DeepSeek message composer not found.' };
      }

      // 3. Stage prompt into textarea using prototype setter to trigger React updates
      composer.focus();
      const promptText = ${promptJson};

      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value')?.set;
      if (nativeSetter) {
        nativeSetter.call(composer, promptText);
      } else {
        composer.value = promptText;
      }
      composer.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: promptText }));
      composer.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      composer.dispatchEvent(new Event('change', { bubbles: true, composed: true }));

      await new Promise((r) => setTimeout(r, 300));

      // 4. Click Send button or fallback to Enter key
      const findSendBtn = () => {
        const sendSelectors = [
          'div[class*="send-btn"]',
          'div[class*="send-button"]',
          'div[role="button"][class*="send"]',
          'button[aria-label*="Send" i]',
          'button[aria-label*="发送"]',
          'button[class*="send"]',
          '#chat-input ~ div[role="button"]',
          'div[class*="input-box"] div[role="button"]',
          '.ds-icon-button'
        ];

        for (const sel of sendSelectors) {
          const btn = document.querySelector(sel);
          if (btn && visible(btn)) {
            const isDisabled = btn.hasAttribute('disabled') ||
              btn.getAttribute('aria-disabled') === 'true' ||
              btn.classList.contains('disabled');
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

      if (targetBtn) {
        targetBtn.click();
      } else {
        // Fallback: Dispatch Enter key event
        composer.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
        composer.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }));
      }

      // 5. Observable submission confirmation
      const prefix = promptText.slice(0, 40);
      let confirmed = false;
      let confirmSignal = 'none';

      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 200));

        // Check user query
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

        // Check stop button
        const stopBtn = document.querySelector('div[class*="stop"], button[aria-label*="Stop" i], .ds-stop-button');
        if (stopBtn && visible(stopBtn)) {
          confirmed = true;
          confirmSignal = 'stop_button_visible';
          break;
        }

        // Check composer cleared
        if ((composer.value || '').trim().length === 0) {
          confirmed = true;
          confirmSignal = 'composer_cleared';
          break;
        }
      }

      return {
        ok: confirmed,
        stage: 'submission_confirmed',
        signal: confirmSignal,
        error: confirmed ? undefined : 'DeepSeek prompt submission could not be verified by observable signals.'
      };
    })()
  `;
}
