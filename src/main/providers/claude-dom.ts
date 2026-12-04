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
 * Locates the active Claude message composer element (ProseMirror rich-text).
 */
export function findComposerElement(root: any): any {
  if (!root || typeof root.querySelectorAll !== 'function') return null;

  const selectors = [
    'div[contenteditable="true"].ProseMirror',
    'fieldset div[contenteditable="true"]',
    'div[contenteditable="true"][role="textbox"]',
    '[data-testid="chat-input"] [contenteditable="true"]',
    'div[contenteditable="true"]',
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
 * Reads text from a Claude composer element.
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
 * Identifies the enabled or candidate Send submit button for Claude.
 */
export function findSendButtonElement(root: any, composer?: any): SendButtonMatch | null {
  if (!root || typeof root.querySelectorAll !== 'function') return null;

  const fieldset = composer && typeof composer.closest === 'function'
    ? composer.closest('fieldset, form, div[class*="input"]')
    : null;
  const searchRoots = fieldset ? [fieldset, root] : [root];

  const candidateSelectors = [
    'button[aria-label*="Send message" i]',
    'button[aria-label*="Send Message" i]',
    'button[aria-label*="Send" i]',
    'button[data-testid="send-button"]',
    'button[aria-label*="Submit" i]',
    'fieldset button[type="button"]',
    'fieldset button[type="submit"]',
    'button[class*="send"]',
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

  // Also check for SVG icon with arrow pointing up or send glyph
  for (const searchRoot of searchRoots) {
    if (!searchRoot || typeof searchRoot.querySelectorAll !== 'function') continue;
    const buttons = Array.from(searchRoot.querySelectorAll('button'));
    for (const btn of buttons as any[]) {
      if (seen.has(btn) || !isElementVisible(btn)) continue;
      seen.add(btn);

      const hasSendSvg = Boolean(
        btn.querySelector?.('svg path[d*="M208"]') ||
        btn.querySelector?.('svg path[d*="M2.01"]') ||
        btn.querySelector?.('svg[data-icon="arrow-up"]') ||
        btn.querySelector?.('svg path[d*="M12 2"]')
      );
      const ariaLabel = String(btn.getAttribute?.('aria-label') || '').toLowerCase();

      if (hasSendSvg || ariaLabel.includes('send') || ariaLabel.includes('submit')) {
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
 * Checks observable evidence in the DOM confirming Claude prompt submission.
 */
export function checkSubmissionEvidenceDOM(
  root: any,
  initialUserCount: number,
  promptPrefix: string
): SubmissionEvidenceResult {
  if (!root || typeof root.querySelectorAll !== 'function') {
    return { confirmed: false, signal: 'invalid_root' };
  }

  // 1. Check user message turn elements
  const userSelectors = [
    'div[data-is-streaming="false"] [data-author="user"]',
    'div[class*="user-message"]',
    'div[font-claude-message="true"][data-is-user="true"]',
    'div[data-test-render-count] div[class*="font-user"]',
    'div.font-user-message',
    'div[data-author="human"]'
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

  // 2. Check stop response button
  const stopSelectors = [
    'button[aria-label*="Stop generating" i]',
    'button[aria-label*="Stop response" i]',
    'button[aria-label*="Stop" i]',
    'button[data-testid="stop-button"]',
    '.stop-generating-button'
  ];

  for (const sel of stopSelectors) {
    const stopEl = root.querySelector?.(sel);
    if (stopEl && isElementVisible(stopEl)) {
      return { confirmed: true, signal: 'stop_button_visible' };
    }
  }

  // 3. Check assistant response elements
  const assistantSelectors = [
    'div[data-is-streaming] [data-author="assistant"]',
    'div.font-claude-message',
    'div[data-author="assistant"]',
    '.claude-response',
    'div[class*="font-claude"]'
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
  hasCloudflare: boolean;
  hasLoginInput: boolean;
  hasPromptInput: boolean;
  isRateLimited: boolean;
}

/**
 * Probes the DOM and URL to determine Claude session readiness.
 */
export function probeClaudeStatusDOM(root: any, currentUrl = ''): ProbeStatusResult {
  if (currentUrl.includes('/login')) {
    return {
      status: 'login_required',
      message: 'Claude login page detected. Click Show/Login to sign in.',
      hasCloudflare: false,
      hasLoginInput: true,
      hasPromptInput: false,
      isRateLimited: false,
    };
  }

  if (!root || typeof root.querySelectorAll !== 'function') {
    return {
      status: 'not_configured',
      message: 'Document not loaded.',
      hasCloudflare: false,
      hasLoginInput: false,
      hasPromptInput: false,
      isRateLimited: false,
    };
  }

  // 1. Cloudflare Challenge Detection
  const cfSelectors = [
    '#challenge-stage',
    'iframe[src*="challenges.cloudflare.com"]',
    'iframe[src*="turnstile"]'
  ];
  const hasCloudflare = cfSelectors.some((sel) => !!root.querySelector?.(sel));
  if (hasCloudflare) {
    return {
      status: 'manual_intervention_required',
      message: 'Cloudflare verification required. Open Claude window to solve challenge.',
      hasCloudflare: true,
      hasLoginInput: false,
      hasPromptInput: false,
      isRateLimited: false,
    };
  }

  // 2. Rate Limit / Quota Exhaustion Detection
  const bodyText = root.body ? String(root.body.innerText || root.body.textContent || '') : '';
  const isRateLimited =
    bodyText.includes('You are out of free messages') ||
    bodyText.includes('resets at') ||
    bodyText.includes('Usage limit reached') ||
    bodyText.includes('message limit');

  if (isRateLimited) {
    return {
      status: 'rate_limited',
      message: 'Claude message limit or cooldown detected.',
      hasCloudflare: false,
      hasLoginInput: false,
      hasPromptInput: false,
      isRateLimited: true,
    };
  }

  // 3. Prompt Input Detection
  const composer = findComposerElement(root);
  const hasPromptInput = Boolean(composer);

  if (hasPromptInput) {
    return {
      status: 'ready',
      message: 'Authenticated and ready.',
      hasCloudflare: false,
      hasLoginInput: false,
      hasPromptInput: true,
      isRateLimited: false,
    };
  }

  // 4. Login Input Detection
  const loginSelectors = [
    'input[type="email"]',
    'button[data-testid="login-button"]',
    'a[href*="/login"]',
    'button[data-testid="email-form-submit"]'
  ];
  const hasLoginInput = loginSelectors.some((sel) => {
    const el = root.querySelector?.(sel);
    return el && isElementVisible(el);
  });

  if (hasLoginInput) {
    return {
      status: 'login_required',
      message: 'Sign in required to use Claude.',
      hasCloudflare: false,
      hasLoginInput: true,
      hasPromptInput: false,
      isRateLimited: false,
    };
  }

  return {
    status: 'not_configured',
    message: 'Waiting for Claude interface to stabilize...',
    hasCloudflare: false,
    hasLoginInput: false,
    hasPromptInput: false,
    isRateLimited: false,
  };
}

/**
 * Builds client-side script to stage prompt into Claude ProseMirror editor and submit.
 */
export function buildClaudeSendScript(prompt: string): string {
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
      const userSelectors = ['div[data-is-streaming="false"] [data-author="user"]', 'div[class*="user-message"]', 'div.font-user-message'];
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
        'div[contenteditable="true"].ProseMirror',
        'fieldset div[contenteditable="true"]',
        'div[contenteditable="true"][role="textbox"]',
        'div[contenteditable="true"]'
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
        return { ok: false, stage: 'find_composer', error: 'Claude ProseMirror composer not found.' };
      }

      // 3. Stage prompt into ProseMirror via DataTransfer clipboard paste event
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
        // Fallback: document.execCommand after selection
        try {
          const sel = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(composer);
          sel.removeAllRanges();
          sel.addRange(range);
          document.execCommand('insertText', false, promptText);
        } catch (e) {
          composer.textContent = promptText;
          composer.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: promptText }));
        }
      }

      await new Promise((r) => setTimeout(r, 300));

      // 4. Locate Send button with bounded retry
      const findSendBtn = () => {
        const sendSelectors = [
          'button[aria-label*="Send message" i]',
          'button[aria-label*="Send Message" i]',
          'button[aria-label*="Send" i]',
          'button[data-testid="send-button"]',
          'button[aria-label*="Submit" i]',
          'fieldset button[type="button"]',
          'fieldset button[type="submit"]',
          'button.send'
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

      if (targetBtn) {
        targetBtn.click();
      } else {
        // Fallback: Dispatch Enter key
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
        const stopBtn = document.querySelector('button[aria-label*="Stop" i], button[data-testid="stop-button"]');
        if (stopBtn && visible(stopBtn)) {
          confirmed = true;
          confirmSignal = 'stop_button_visible';
          break;
        }

        // Check composer cleared
        const currentComposerText = (composer.innerText || composer.textContent || '').trim();
        if (currentComposerText.length === 0 || composer.innerHTML === '<p><br></p>') {
          confirmed = true;
          confirmSignal = 'composer_cleared';
          break;
        }
      }

      return {
        ok: confirmed,
        stage: 'submission_confirmed',
        signal: confirmSignal,
        error: confirmed ? undefined : 'Claude prompt submission could not be verified by observable signals.'
      };
    })()
  `;
}
