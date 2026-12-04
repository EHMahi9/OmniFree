import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findComposerElement,
  findSendButtonElement,
  checkSubmissionEvidenceDOM,
  probeDeepSeekStatusDOM,
  normalizeText,
  readComposerText,
  buildDeepSeekSendScript
} from '../dist-electron/main/providers/deepseek-dom.js';

// ----------------------------------------------------------------------------
// Deterministic Mock DOM Fixture Implementation for DeepSeek Testing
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
    this.classList = {
      contains: (cls) => this.className.split(/\s+/).includes(cls)
    };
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
      else if (sel === '#chat-input' && node.id === 'chat-input') matched = true;
      else if (sel.startsWith('.')) {
        const cls = sel.substring(1);
        if (node.className.includes(cls)) matched = true;
      } else if (sel.includes('[class*=')) {
        const match = sel.match(/\[class\*=["']?([^"']+)["']?\]/);
        if (match && node.className.includes(match[1])) matched = true;
      } else if (sel.includes('[role="button"]')) {
        if (node.getAttribute('role') === 'button') matched = true;
      } else if (sel.includes('[aria-label*=')) {
        const match = sel.match(/\[aria-label\*=["']?([^"']+)["']?(\s+i)?\]/i);
        const actual = node.getAttribute('aria-label') || '';
        if (match && actual.toLowerCase().includes(match[1].toLowerCase())) matched = true;
      } else if (sel.includes('iframe[src*=')) {
        const match = sel.match(/iframe\[src\*=["']?([^"']+)["']?\]/);
        if (tag === 'iframe' && match && (node.getAttribute('src') || '').includes(match[1])) matched = true;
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
test('DeepSeek Submission 1 (Mocked): Current supported Send control found (div.send-btn)', () => {
  const composer = new MockElement('TEXTAREA', { id: 'chat-input' });
  const sendButton = new MockElement('DIV', { class: 'send-btn', role: 'button', 'aria-label': 'Send' });
  const container = new MockElement('DIV', { class: 'input-box' }, [composer, sendButton]);
  const doc = new MockDocument([container]);

  const match = findSendButtonElement(doc, composer);
  assert.ok(match, 'Send button must be found');
  assert.equal(match.disabled, false);
  assert.equal(match.button, sendButton);
});

// ----------------------------------------------------------------------------
// Test 2: Alternative supported Send controls found across UI variations
// ----------------------------------------------------------------------------
test('DeepSeek Submission 2 (Mocked): Alternative supported Send controls found across UI variations', () => {
  // Case A: button with aria-label="Send"
  const compA = new MockElement('TEXTAREA', { id: 'chat-input' });
  const btnA = new MockElement('BUTTON', { 'aria-label': 'Send message' });
  const docA = new MockDocument([compA, btnA]);
  const matchA = findSendButtonElement(docA, compA);
  assert.ok(matchA);
  assert.equal(matchA.button, btnA);

  // Case B: .ds-icon-button
  const compB = new MockElement('TEXTAREA', { id: 'chat-input' });
  const btnB = new MockElement('DIV', { class: 'ds-icon-button send' });
  const docB = new MockDocument([compB, btnB]);
  const matchB = findSendButtonElement(docB, compB);
  assert.ok(matchB);
  assert.equal(matchB.button, btnB);
});

// ----------------------------------------------------------------------------
// Test 3: Composer present but Send button unavailable
// ----------------------------------------------------------------------------
test('DeepSeek Submission 3 (Mocked): Composer present but Send button unavailable', () => {
  const composer = new MockElement('TEXTAREA', { id: 'chat-input' });
  const doc = new MockDocument([composer]);

  const match = findSendButtonElement(doc, composer);
  assert.equal(match, null, 'Should return null when send button is absent');
});

// ----------------------------------------------------------------------------
// Test 4: Disabled Send button is recognized as disabled
// ----------------------------------------------------------------------------
test('DeepSeek Submission 4 (Mocked): Disabled Send button is recognized as disabled', () => {
  const composer = new MockElement('TEXTAREA', { id: 'chat-input' });
  const sendBtn = new MockElement('DIV', { class: 'send-btn disabled', 'aria-disabled': 'true' });
  const doc = new MockDocument([composer, sendBtn]);

  const match = findSendButtonElement(doc, composer);
  assert.ok(match);
  assert.equal(match.disabled, true);
});

// ----------------------------------------------------------------------------
// Test 5: Ignores inactive or hidden inputs and selects active #chat-input
// ----------------------------------------------------------------------------
test('DeepSeek Submission 5 (Mocked): Ignores inactive or hidden inputs and selects active #chat-input', () => {
  const hiddenInput = new MockElement('TEXTAREA', { id: 'old-input', visible: false });
  const activeInput = new MockElement('TEXTAREA', { id: 'chat-input', visible: true });
  const doc = new MockDocument([hiddenInput, activeInput]);

  const composer = findComposerElement(doc);
  assert.ok(composer);
  assert.equal(composer, activeInput);
});

// ----------------------------------------------------------------------------
// Test 6: Detects unconfirmed submission and returns clear signal
// ----------------------------------------------------------------------------
test('DeepSeek Submission 6 (Mocked): Detects unconfirmed submission and returns clear signal', () => {
  const doc = new MockDocument([]);
  const result = checkSubmissionEvidenceDOM(doc, 0, 'Code spec');
  assert.equal(result.confirmed, false);
  assert.equal(result.signal, 'none');
});

// ----------------------------------------------------------------------------
// Test 7: Confirms submission via observable user query message element
// ----------------------------------------------------------------------------
test('DeepSeek Submission 7 (Mocked): Confirms submission via observable user query message element', () => {
  const userMsg = new MockElement('DIV', { class: 'chat-message-user' }, [], 'Code spec verification for DeepSeek');
  const doc = new MockDocument([userMsg]);

  const result = checkSubmissionEvidenceDOM(doc, 0, 'Code spec');
  assert.equal(result.confirmed, true);
  assert.equal(result.signal, 'user_message_count_increased');
});

// ----------------------------------------------------------------------------
// Test 8: Confirms submission via observable stop generation button
// ----------------------------------------------------------------------------
test('DeepSeek Submission 8 (Mocked): Confirms submission via observable stop generation button', () => {
  const stopBtn = new MockElement('DIV', { class: 'stop-btn', 'aria-label': 'Stop generating' });
  const doc = new MockDocument([stopBtn]);

  const result = checkSubmissionEvidenceDOM(doc, 0, 'Code spec');
  assert.equal(result.confirmed, true);
  assert.equal(result.signal, 'stop_button_visible');
});

// ----------------------------------------------------------------------------
// Test 9: Client script includes prototype setter for React value tracking
// ----------------------------------------------------------------------------
test('DeepSeek Submission 9 (Mocked): Client script includes prototype setter for React tracking', () => {
  const script = buildDeepSeekSendScript('Test prompt for DeepSeek');
  assert.ok(script.includes('HTMLTextAreaElement.prototype'));
  assert.ok(script.includes('#chat-input'));
  assert.ok(script.includes('Enter'));
  assert.ok(script.includes('submission_confirmed'));
});

// ----------------------------------------------------------------------------
// Test 10: Probe detects security verification / geetest challenge
// ----------------------------------------------------------------------------
test('DeepSeek Submission 10 (Mocked): Probe detects security challenge / CAPTCHA', () => {
  const geetestEl = new MockElement('DIV', { class: 'geetest_holder' });
  const doc = new MockDocument([geetestEl]);

  const res = probeDeepSeekStatusDOM(doc, 'https://chat.deepseek.com');
  assert.equal(res.status, 'manual_intervention_required');
  assert.equal(res.hasVerification, true);
});

// ----------------------------------------------------------------------------
// Test 11: Probe detects server busy / rate limit
// ----------------------------------------------------------------------------
test('DeepSeek Submission 11 (Mocked): Probe detects server busy / rate limit', () => {
  const doc = new MockDocument([]);
  doc.body.innerText = 'The server is busy. Please try again later or wait.';

  const res = probeDeepSeekStatusDOM(doc, 'https://chat.deepseek.com');
  assert.equal(res.status, 'rate_limited');
  assert.equal(res.isRateLimited, true);
});

// ----------------------------------------------------------------------------
// Test 12: Probe detects ready state when #chat-input textarea is interactive
// ----------------------------------------------------------------------------
test('DeepSeek Submission 12 (Mocked): Probe detects ready state when #chat-input is interactive', () => {
  const composer = new MockElement('TEXTAREA', { id: 'chat-input' });
  const doc = new MockDocument([composer]);

  const res = probeDeepSeekStatusDOM(doc, 'https://chat.deepseek.com');
  assert.equal(res.status, 'ready');
  assert.equal(res.hasPromptInput, true);
});
