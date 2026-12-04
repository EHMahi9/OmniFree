import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findComposerElement,
  findSendButtonElement,
  checkSubmissionEvidenceDOM,
  probeGeminiStatusDOM,
  normalizeText,
  readComposerText,
  buildGeminiSendScript
} from '../dist-electron/main/providers/gemini-dom.js';

// ----------------------------------------------------------------------------
// Deterministic Mock DOM Fixture Implementation for Gemini Testing
// ----------------------------------------------------------------------------

class MockElement {
  constructor(tagName, attrs = {}, children = [], text = '') {
    this.tagName = tagName.toUpperCase();
    this.attributes = { ...attrs };
    this.children = [];
    this.innerText = text;
    this.textContent = text;
    this.value = attrs.value || '';
    this.disabled = Boolean(attrs.disabled);
    this.visible = attrs.visible !== false;
    this.offsetWidth = this.visible ? 100 : 0;
    this.offsetHeight = this.visible ? 30 : 0;
    this.id = attrs.id || '';
    this.className = attrs.class || '';
    this.clicked = false;
    this.isFocused = false;
    this.parent = null;
    this.dispatchedEvents = [];

    for (const child of children) {
      this.appendChild(child);
    }
  }

  appendChild(child) {
    child.parent = this;
    this.children.push(child);
  }

  getAttribute(name) {
    if (name === 'aria-disabled') return this.attributes['aria-disabled'] ?? (this.disabled ? 'true' : null);
    if (name === 'aria-hidden') return this.attributes['aria-hidden'] ?? null;
    return this.attributes[name] ?? null;
  }

  setAttribute(name, val) {
    this.attributes[name] = String(val);
    if (name === 'disabled') this.disabled = true;
    if (name === 'id') this.id = String(val);
    if (name === 'class') this.className = String(val);
  }

  hasAttribute(name) {
    return name in this.attributes;
  }

  removeAttribute(name) {
    delete this.attributes[name];
    if (name === 'disabled') this.disabled = false;
  }

  click() {
    this.clicked = true;
  }

  focus() {
    this.isFocused = true;
  }

  dispatchEvent(evt) {
    this.dispatchedEvents.push(evt);
    return true;
  }

  closest(selector) {
    let curr = this.parent;
    while (curr) {
      if (curr.matches && curr.matches(selector)) return curr;
      curr = curr.parent;
    }
    return null;
  }

  matches(selector) {
    const sel = selector.toLowerCase().trim();
    if (sel === 'textarea') return this.tagName === 'TEXTAREA';
    if (sel === 'button') return this.tagName === 'BUTTON';
    if (sel === 'rich-textarea') return this.tagName === 'RICH-TEXTAREA';
    if (sel.startsWith('.')) return this.className.includes(sel.substring(1));
    if (sel.startsWith('#')) return this.id.toLowerCase() === sel.substring(1);
    return false;
  }

  querySelector(selector) {
    const all = this.querySelectorAll(selector);
    return all.length > 0 ? all[0] : null;
  }

  querySelectorAll(selector) {
    const results = [];
    const sel = selector.trim();

    const check = (node) => {
      let matched = false;
      const tag = node.tagName.toLowerCase();

      if (sel === 'textarea' && tag === 'textarea') matched = true;
      else if (sel === 'button' && tag === 'button') matched = true;
      else if (sel === 'button.send-button' && tag === 'button' && node.className.includes('send-button')) matched = true;
      else if (sel === 'user-query' && tag === 'user-query') matched = true;
      else if (sel === 'model-response' && tag === 'model-response') matched = true;
      else if (sel === 'rich-textarea' && tag === 'rich-textarea') matched = true;
      else if (sel.startsWith('.')) {
        const cls = sel.substring(1);
        if (node.className.includes(cls)) matched = true;
      } else if (sel.includes('[contenteditable="true"]')) {
        if (node.getAttribute('contenteditable') === 'true') matched = true;
      } else if (sel.includes('[data-mat-icon-name=')) {
        const match = sel.match(/\[data-mat-icon-name=["']?([^"']+)["']?\]/);
        if (match && node.getAttribute('data-mat-icon-name') === match[1]) matched = true;
      } else if (sel.includes('[aria-label*=')) {
        const match = sel.match(/\[aria-label\*=["']?([^"']+)["']?(\s+i)?\]/i);
        const actual = node.getAttribute('aria-label') || '';
        if (match && actual.toLowerCase().includes(match[1].toLowerCase())) matched = true;
      } else if (sel.includes('a[href*=')) {
        const match = sel.match(/a\[href\*=["']?([^"']+)["']?\]/);
        if (tag === 'a' && match && (node.getAttribute('href') || '').includes(match[1])) matched = true;
      }

      if (matched) results.push(node);

      for (const child of node.children) {
        check(child);
      }
    };

    for (const child of this.children) {
      check(child);
    }

    return results;
  }
}

class MockDocument extends MockElement {
  constructor(children = []) {
    super('DOCUMENT', {}, children);
    this.body = new MockElement('BODY', {}, children);
  }

  querySelector(selector) {
    return this.body.querySelector(selector);
  }

  querySelectorAll(selector) {
    return this.body.querySelectorAll(selector);
  }
}

// ----------------------------------------------------------------------------
// Test 1: Current supported Send control found
// ----------------------------------------------------------------------------
test('Gemini Submission 1 (Mocked): Current supported Send control found (button.send-button)', () => {
  const composer = new MockElement('DIV', { contenteditable: 'true' });
  const richTextarea = new MockElement('RICH-TEXTAREA', {}, [composer]);
  const sendButton = new MockElement('BUTTON', { class: 'send-button', 'aria-label': 'Send message' });
  const doc = new MockDocument([richTextarea, sendButton]);

  const match = findSendButtonElement(doc, composer);
  assert.ok(match, 'Send button must be found');
  assert.equal(match.disabled, false);
  assert.equal(match.button, sendButton);
});

// ----------------------------------------------------------------------------
// Test 2: Alternative supported Send controls found across UI variations
// ----------------------------------------------------------------------------
test('Gemini Submission 2 (Mocked): Alternative supported Send controls found across UI variations', () => {
  // Case A: button with aria-label="Send prompt"
  const compA = new MockElement('DIV', { contenteditable: 'true' });
  const btnA = new MockElement('BUTTON', { 'aria-label': 'Send prompt' });
  const docA = new MockDocument([compA, btnA]);
  const matchA = findSendButtonElement(docA, compA);
  assert.ok(matchA);
  assert.equal(matchA.button, btnA);

  // Case B: button with data-mat-icon-name="send"
  const compB = new MockElement('DIV', { contenteditable: 'true' });
  const btnB = new MockElement('BUTTON', { 'data-mat-icon-name': 'send' });
  const docB = new MockDocument([compB, btnB]);
  const matchB = findSendButtonElement(docB, compB);
  assert.ok(matchB);
  assert.equal(matchB.button, btnB);
});

// ----------------------------------------------------------------------------
// Test 3: Composer present but Send button unavailable
// ----------------------------------------------------------------------------
test('Gemini Submission 3 (Mocked): Composer present but Send button unavailable', () => {
  const composer = new MockElement('DIV', { contenteditable: 'true' });
  const doc = new MockDocument([composer]);

  const match = findSendButtonElement(doc, composer);
  assert.equal(match, null, 'Should return null when send button is absent');
});

// ----------------------------------------------------------------------------
// Test 4: Disabled Send button is recognized as disabled
// ----------------------------------------------------------------------------
test('Gemini Submission 4 (Mocked): Disabled Send button is recognized as disabled', () => {
  const composer = new MockElement('DIV', { contenteditable: 'true' });
  const sendBtn = new MockElement('BUTTON', { class: 'send-button', disabled: 'true', 'aria-disabled': 'true' });
  const doc = new MockDocument([composer, sendBtn]);

  const match = findSendButtonElement(doc, composer);
  assert.ok(match);
  assert.equal(match.disabled, true);
});

// ----------------------------------------------------------------------------
// Test 5: Ignores inactive or hidden inputs and selects active rich-textarea
// ----------------------------------------------------------------------------
test('Gemini Submission 5 (Mocked): Ignores inactive or hidden inputs and selects active rich-textarea', () => {
  const hiddenInput = new MockElement('DIV', { contenteditable: 'true', visible: false });
  const activeInput = new MockElement('DIV', { contenteditable: 'true', visible: true });
  const richTextarea = new MockElement('RICH-TEXTAREA', {}, [activeInput]);
  const doc = new MockDocument([hiddenInput, richTextarea]);

  const composer = findComposerElement(doc);
  assert.ok(composer);
  assert.equal(composer, activeInput);
});

// ----------------------------------------------------------------------------
// Test 6: Detects unconfirmed submission and returns clear signal
// ----------------------------------------------------------------------------
test('Gemini Submission 6 (Mocked): Detects unconfirmed submission and returns clear signal', () => {
  const doc = new MockDocument([]);
  const result = checkSubmissionEvidenceDOM(doc, 0, 'Implement router');
  assert.equal(result.confirmed, false);
  assert.equal(result.signal, 'none');
});

// ----------------------------------------------------------------------------
// Test 7: Confirms submission via observable user query message element
// ----------------------------------------------------------------------------
test('Gemini Submission 7 (Mocked): Confirms submission via observable user query message element', () => {
  const userMsg = new MockElement('USER-QUERY', {}, [], 'Implement router for Dr. Momenul Islam');
  const doc = new MockDocument([userMsg]);

  const result = checkSubmissionEvidenceDOM(doc, 0, 'Implement router');
  assert.equal(result.confirmed, true);
  assert.equal(result.signal, 'user_message_count_increased');
});

// ----------------------------------------------------------------------------
// Test 8: Confirms submission via observable stop response button
// ----------------------------------------------------------------------------
test('Gemini Submission 8 (Mocked): Confirms submission via observable stop response button', () => {
  const stopBtn = new MockElement('BUTTON', { 'aria-label': 'Stop response' });
  const doc = new MockDocument([stopBtn]);

  const result = checkSubmissionEvidenceDOM(doc, 0, 'Implement router');
  assert.equal(result.confirmed, true);
  assert.equal(result.signal, 'stop_or_loading_indicator_visible');
});

// ----------------------------------------------------------------------------
// Test 9: Client script includes retry mechanism for delayed Angular button rendering
// ----------------------------------------------------------------------------
test('Gemini Submission 9 (Mocked): Client script includes retry mechanism for delayed Angular rendering', () => {
  const script = buildGeminiSendScript('Test prompt for Gemini');
  assert.ok(script.includes('findSendBtn'));
  assert.ok(script.includes('DataTransfer'));
  assert.ok(script.includes('rich-textarea'));
  assert.ok(script.includes('submission_confirmed'));
});

// ----------------------------------------------------------------------------
// Test 10: Probe detects login-required state
// ----------------------------------------------------------------------------
test('Gemini Submission 10 (Mocked): Probe detects login-required state', () => {
  // Case A: Redirect to accounts.google.com
  const resA = probeGeminiStatusDOM(null, 'https://accounts.google.com/signin/v2/identifier');
  assert.equal(resA.status, 'login_required');
  assert.equal(resA.hasLoginButton, true);

  // Case B: Sign-in button on gemini landing
  const signInBtn = new MockElement('BUTTON', { 'aria-label': 'Sign in' });
  const docB = new MockDocument([signInBtn]);
  const resB = probeGeminiStatusDOM(docB, 'https://gemini.google.com');
  assert.equal(resB.status, 'login_required');
});

// ----------------------------------------------------------------------------
// Test 11: Probe detects rate limit or quota exceeded
// ----------------------------------------------------------------------------
test('Gemini Submission 11 (Mocked): Probe detects rate limit or quota exceeded', () => {
  const doc = new MockDocument([]);
  doc.body.innerText = 'You have reached your limit for Gemini models. Please wait before retrying.';

  const res = probeGeminiStatusDOM(doc, 'https://gemini.google.com/app');
  assert.equal(res.status, 'rate_limited');
  assert.equal(res.isRateLimited, true);
});

// ----------------------------------------------------------------------------
// Test 12: Probe detects ready state when rich-textarea composer is interactive
// ----------------------------------------------------------------------------
test('Gemini Submission 12 (Mocked): Probe detects ready state when composer is interactive', () => {
  const composer = new MockElement('DIV', { contenteditable: 'true' });
  const richTextarea = new MockElement('RICH-TEXTAREA', {}, [composer]);
  const doc = new MockDocument([richTextarea]);

  const res = probeGeminiStatusDOM(doc, 'https://gemini.google.com/app');
  assert.equal(res.status, 'ready');
  assert.equal(res.hasPromptInput, true);
});
