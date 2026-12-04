import test from 'node:test';
import assert from 'node:assert/strict';
import {
  findComposerElement,
  findSendButtonElement,
  checkSubmissionEvidenceDOM,
  probeClaudeStatusDOM,
  normalizeText,
  readComposerText,
  buildClaudeSendScript
} from '../dist-electron/main/providers/claude-dom.js';

// ----------------------------------------------------------------------------
// Deterministic Mock DOM Fixture Implementation for Claude Testing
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
    if (sel === 'fieldset') return this.tagName === 'FIELDSET';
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
      else if (sel === 'fieldset' && tag === 'fieldset') matched = true;
      else if (sel.startsWith('.')) {
        const cls = sel.substring(1);
        if (node.className.includes(cls)) matched = true;
      } else if (sel.includes('[contenteditable="true"]')) {
        if (node.getAttribute('contenteditable') === 'true') matched = true;
      } else if (sel.includes('.ProseMirror')) {
        if (node.className.includes('ProseMirror')) matched = true;
      } else if (sel.includes('[data-author=')) {
        const match = sel.match(/\[data-author=["']?([^"']+)["']?\]/);
        if (match && node.getAttribute('data-author') === match[1]) matched = true;
      } else if (sel.includes('[data-testid=')) {
        const match = sel.match(/\[data-testid=["']?([^"']+)["']?\]/);
        if (match && node.getAttribute('data-testid') === match[1]) matched = true;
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
test('Claude Submission 1 (Mocked): Current supported Send control found (button[data-testid="send-button"])', () => {
  const composer = new MockElement('DIV', { class: 'ProseMirror', contenteditable: 'true' });
  const sendButton = new MockElement('BUTTON', { 'data-testid': 'send-button', 'aria-label': 'Send message' });
  const fieldset = new MockElement('FIELDSET', {}, [composer, sendButton]);
  const doc = new MockDocument([fieldset]);

  const match = findSendButtonElement(doc, composer);
  assert.ok(match, 'Send button must be found');
  assert.equal(match.disabled, false);
  assert.equal(match.button, sendButton);
});

// ----------------------------------------------------------------------------
// Test 2: Alternative supported Send controls found across UI variations
// ----------------------------------------------------------------------------
test('Claude Submission 2 (Mocked): Alternative supported Send controls found across UI variations', () => {
  // Case A: button with aria-label="Send message"
  const compA = new MockElement('DIV', { class: 'ProseMirror', contenteditable: 'true' });
  const btnA = new MockElement('BUTTON', { 'aria-label': 'Send message' });
  const docA = new MockDocument([compA, btnA]);
  const matchA = findSendButtonElement(docA, compA);
  assert.ok(matchA);
  assert.equal(matchA.button, btnA);

  // Case B: fieldset button[type="button"]
  const compB = new MockElement('DIV', { class: 'ProseMirror', contenteditable: 'true' });
  const btnB = new MockElement('BUTTON', { type: 'button', 'aria-label': 'Submit' });
  const fieldsetB = new MockElement('FIELDSET', {}, [compB, btnB]);
  const docB = new MockDocument([fieldsetB]);
  const matchB = findSendButtonElement(docB, compB);
  assert.ok(matchB);
  assert.equal(matchB.button, btnB);
});

// ----------------------------------------------------------------------------
// Test 3: Composer present but Send button unavailable
// ----------------------------------------------------------------------------
test('Claude Submission 3 (Mocked): Composer present but Send button unavailable', () => {
  const composer = new MockElement('DIV', { class: 'ProseMirror', contenteditable: 'true' });
  const doc = new MockDocument([composer]);

  const match = findSendButtonElement(doc, composer);
  assert.equal(match, null, 'Should return null when send button is absent');
});

// ----------------------------------------------------------------------------
// Test 4: Disabled Send button is recognized as disabled
// ----------------------------------------------------------------------------
test('Claude Submission 4 (Mocked): Disabled Send button is recognized as disabled', () => {
  const composer = new MockElement('DIV', { class: 'ProseMirror', contenteditable: 'true' });
  const sendBtn = new MockElement('BUTTON', { 'data-testid': 'send-button', 'aria-disabled': 'true', disabled: 'true' });
  const doc = new MockDocument([composer, sendBtn]);

  const match = findSendButtonElement(doc, composer);
  assert.ok(match);
  assert.equal(match.disabled, true);
});

// ----------------------------------------------------------------------------
// Test 5: Ignores inactive or hidden inputs and selects active ProseMirror editor
// ----------------------------------------------------------------------------
test('Claude Submission 5 (Mocked): Ignores inactive or hidden inputs and selects active ProseMirror', () => {
  const hiddenInput = new MockElement('DIV', { class: 'ProseMirror', contenteditable: 'true', visible: false });
  const activeInput = new MockElement('DIV', { class: 'ProseMirror', contenteditable: 'true', visible: true });
  const doc = new MockDocument([hiddenInput, activeInput]);

  const composer = findComposerElement(doc);
  assert.ok(composer);
  assert.equal(composer, activeInput);
});

// ----------------------------------------------------------------------------
// Test 6: Detects unconfirmed submission and returns clear signal
// ----------------------------------------------------------------------------
test('Claude Submission 6 (Mocked): Detects unconfirmed submission and returns clear signal', () => {
  const doc = new MockDocument([]);
  const result = checkSubmissionEvidenceDOM(doc, 0, 'Audit plan');
  assert.equal(result.confirmed, false);
  assert.equal(result.signal, 'none');
});

// ----------------------------------------------------------------------------
// Test 7: Confirms submission via observable user message element
// ----------------------------------------------------------------------------
test('Claude Submission 7 (Mocked): Confirms submission via observable user message element', () => {
  const userMsg = new MockElement('DIV', { 'data-author': 'user' }, [], 'Audit plan verification for Claude');
  const doc = new MockDocument([userMsg]);

  const result = checkSubmissionEvidenceDOM(doc, 0, 'Audit plan');
  assert.equal(result.confirmed, true);
  assert.equal(result.signal, 'user_message_count_increased');
});

// ----------------------------------------------------------------------------
// Test 8: Confirms submission via observable stop response button
// ----------------------------------------------------------------------------
test('Claude Submission 8 (Mocked): Confirms submission via observable stop response button', () => {
  const stopBtn = new MockElement('BUTTON', { 'data-testid': 'stop-button', 'aria-label': 'Stop response' });
  const doc = new MockDocument([stopBtn]);

  const result = checkSubmissionEvidenceDOM(doc, 0, 'Audit plan');
  assert.equal(result.confirmed, true);
  assert.equal(result.signal, 'stop_button_visible');
});

// ----------------------------------------------------------------------------
// Test 9: Client script includes DataTransfer paste event staging for ProseMirror
// ----------------------------------------------------------------------------
test('Claude Submission 9 (Mocked): Client script includes DataTransfer paste staging for ProseMirror', () => {
  const script = buildClaudeSendScript('Test prompt for Claude');
  assert.ok(script.includes('DataTransfer'));
  assert.ok(script.includes('ClipboardEvent'));
  assert.ok(script.includes('ProseMirror'));
  assert.ok(script.includes('submission_confirmed'));
});

// ----------------------------------------------------------------------------
// Test 10: Probe detects Cloudflare verification / Turnstile challenge
// ----------------------------------------------------------------------------
test('Claude Submission 10 (Mocked): Probe detects Cloudflare / Turnstile challenge', () => {
  const cfIframe = new MockElement('IFRAME', { src: 'https://challenges.cloudflare.com/turnstile' });
  const doc = new MockDocument([cfIframe]);

  const res = probeClaudeStatusDOM(doc, 'https://claude.ai/chats');
  assert.equal(res.status, 'manual_intervention_required');
  assert.equal(res.hasCloudflare, true);
});

// ----------------------------------------------------------------------------
// Test 11: Probe detects usage limit / quota exhaustion
// ----------------------------------------------------------------------------
test('Claude Submission 11 (Mocked): Probe detects usage limit or quota exhaustion', () => {
  const doc = new MockDocument([]);
  doc.body.innerText = 'You are out of free messages until 8 PM. Please upgrade to Pro for more access.';

  const res = probeClaudeStatusDOM(doc, 'https://claude.ai/chats');
  assert.equal(res.status, 'rate_limited');
  assert.equal(res.isRateLimited, true);
});

// ----------------------------------------------------------------------------
// Test 12: Probe detects ready state when ProseMirror composer is interactive
// ----------------------------------------------------------------------------
test('Claude Submission 12 (Mocked): Probe detects ready state when ProseMirror is interactive', () => {
  const composer = new MockElement('DIV', { class: 'ProseMirror', contenteditable: 'true' });
  const doc = new MockDocument([composer]);

  const res = probeClaudeStatusDOM(doc, 'https://claude.ai/chats');
  assert.equal(res.status, 'ready');
  assert.equal(res.hasPromptInput, true);
});
