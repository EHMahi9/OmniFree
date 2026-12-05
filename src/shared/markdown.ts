export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'code'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'em'; text: string }
  | { type: 'link'; text: string; href: string }
  | { type: 'br' };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: InlineToken[] }
  | { type: 'paragraph'; inlines: InlineToken[] }
  | { type: 'blockquote'; blocks: MarkdownBlock[] }
  | { type: 'list'; ordered: boolean; items: InlineToken[][] }
  | { type: 'code'; lang: string; code: string; unclosed?: boolean }
  | { type: 'table'; headers: InlineToken[][]; rows: InlineToken[][][] }
  | { type: 'think'; content: string; unclosed?: boolean }
  | { type: 'hr' };

const ALLOWED_URL_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

/** Validates link destinations so unsafe schemes (javascript:, data:, etc.) are never rendered as anchors. */
export function sanitizeLinkHref(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (!ALLOWED_URL_PROTOCOLS.has(parsed.protocol.toLowerCase())) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function parseInlines(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let i = 0;
  let plain = '';

  const flushPlain = (): void => {
    if (plain.length > 0) {
      tokens.push({ type: 'text', text: plain });
      plain = '';
    }
  };

  while (i < input.length) {
    // Explicit safe line breaks commonly emitted inside Markdown tables (<br>, <br/>, <br />)
    if (input[i] === '<') {
      const brMatch = /^<br\s*\/?>/i.exec(input.slice(i));
      if (brMatch) {
        flushPlain();
        tokens.push({ type: 'br' });
        i += brMatch[0].length;
        continue;
      }
    }

    // Inline code: `...`
    if (input[i] === '`') {
      const end = input.indexOf('`', i + 1);
      if (end !== -1) {
        flushPlain();
        tokens.push({ type: 'code', text: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    // Link: [label](url)
    if (input[i] === '[') {
      const closeBracket = input.indexOf(']', i + 1);
      if (closeBracket !== -1 && input[closeBracket + 1] === '(') {
        const closeParen = input.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const label = input.slice(i + 1, closeBracket);
          const rawHref = input.slice(closeBracket + 2, closeParen);
          const safeHref = sanitizeLinkHref(rawHref);
          flushPlain();
          if (safeHref) {
            tokens.push({ type: 'link', text: label || safeHref, href: safeHref });
          } else {
            tokens.push({ type: 'text', text: label ? `${label} (${rawHref})` : rawHref });
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold: **...** or __...__
    if ((input[i] === '*' && input[i + 1] === '*') || (input[i] === '_' && input[i + 1] === '_')) {
      const delim = input.slice(i, i + 2);
      const end = input.indexOf(delim, i + 2);
      if (end !== -1 && end > i + 2) {
        flushPlain();
        tokens.push({ type: 'strong', text: input.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }

    // Italic: *...*
    if (input[i] === '*' && input[i + 1] !== '*') {
      const end = input.indexOf('*', i + 1);
      if (end !== -1 && end > i + 1 && input[i + 1] !== ' ') {
        flushPlain();
        tokens.push({ type: 'em', text: input.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    plain += input[i];
    i += 1;
  }

  flushPlain();
  return tokens;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|')) trimmed = trimmed.slice(0, -1);
  return trimmed.split('|').map((cell) => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableRow(trimmed);
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function isBlockStart(lines: string[], idx: number): boolean {
  const line = lines[idx];
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^<think>/i.test(trimmed)) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^#{1,6}\s+/.test(trimmed)) return true;
  if (/^>\s?/.test(trimmed)) return true;
  if (/^[-*+]\s+/.test(trimmed)) return true;
  if (/^\d+\.\s+/.test(trimmed)) return true;
  if (/^(-{3,}|\*{3,})$/.test(trimmed)) return true;
  if (trimmed.includes('|') && idx + 1 < lines.length && isTableSeparator(lines[idx + 1])) return true;
  return false;
}

/**
 * Parses Markdown into structured AST blocks cleanly without HTML evaluation.
 * Supports unclosed fenced code blocks so streaming responses render incrementally.
 */
export function parseMarkdown(source: string): MarkdownBlock[] {
  const normalized = (source || '').replace(/\r\n/g, '\n');
  const lines = normalized.split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    // Reasoning trace block emitted by DeepSeek-R1 (<think>...</think>)
    if (/^<think>/i.test(trimmed)) {
      const thinkLines: string[] = [];
      let closed = false;
      const afterOpen = trimmed.replace(/^<think>/i, '');
      if (afterOpen) {
        const closeInline = afterOpen.indexOf('</think>');
        if (closeInline !== -1) {
          thinkLines.push(afterOpen.slice(0, closeInline));
          closed = true;
          const tail = afterOpen.slice(closeInline + '</think>'.length).trim();
          blocks.push({ type: 'think', content: thinkLines.join('\n').trim(), unclosed: false });
          i += 1;
          if (tail) blocks.push(...parseMarkdown(tail));
          continue;
        }
        thinkLines.push(afterOpen);
      }
      i += 1;
      while (i < lines.length) {
        const cur = lines[i];
        const closeIdx = cur.toLowerCase().indexOf('</think>');
        if (closeIdx !== -1) {
          const before = cur.slice(0, closeIdx);
          if (before.trim()) thinkLines.push(before);
          closed = true;
          i += 1;
          break;
        }
        thinkLines.push(cur);
        i += 1;
      }
      blocks.push({
        type: 'think',
        content: thinkLines.join('\n').trim(),
        unclosed: !closed,
      });
      continue;
    }

    // Fenced code block (supports unclosed fences mid-stream)
    const fenceMatch = /^```([^\s`]*)/.exec(trimmed);
    if (fenceMatch) {
      const lang = fenceMatch[1] || '';
      const codeLines: string[] = [];
      let closed = false;
      i += 1;
      while (i < lines.length) {
        if (/^```\s*$/.test(lines[i].trim())) {
          closed = true;
          i += 1;
          break;
        }
        codeLines.push(lines[i]);
        i += 1;
      }
      blocks.push({
        type: 'code',
        lang,
        code: codeLines.join('\n'),
        unclosed: !closed,
      });
      continue;
    }

    // Horizontal rule
    if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    // Heading
    const headingMatch = /^(#{1,6})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({ type: 'heading', level, inlines: parseInlines(headingMatch[2]) });
      i += 1;
      continue;
    }

    // GFM Pipe table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      const headers = splitTableRow(line).map((cell) => parseInlines(cell));
      i += 2; // skip header & separator
      const rows: InlineToken[][][] = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim().length > 0) {
        const rowCells = splitTableRow(lines[i]).map((cell) => parseInlines(cell));
        while (rowCells.length < headers.length) rowCells.push([]);
        rows.push(rowCells.slice(0, headers.length));
        i += 1;
      }
      blocks.push({ type: 'table', headers, rows });
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push({ type: 'blockquote', blocks: parseMarkdown(quoteLines.join('\n')) });
      continue;
    }

    // Unordered or ordered list
    const ulMatch = /^[-*+]\s+(.+)$/.exec(trimmed);
    const olMatch = /^\d+\.\s+(.+)$/.exec(trimmed);
    if (ulMatch || olMatch) {
      const ordered = Boolean(olMatch);
      const items: InlineToken[][] = [];
      while (i < lines.length) {
        const current = lines[i].trim();
        const match = ordered ? /^\d+\.\s+(.+)$/.exec(current) : /^[-*+]\s+(.+)$/.exec(current);
        if (!match) break;
        items.push(parseInlines(match[1]));
        i += 1;
      }
      blocks.push({ type: 'list', ordered, items });
      continue;
    }

    // Paragraph
    const paraLines: string[] = [trimmed];
    i += 1;
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push({ type: 'paragraph', inlines: parseInlines(paraLines.join(' ')) });
  }

  return blocks;
}

/**
 * Returns the language string if a Markdown document ends inside an unclosed fenced code block,
 * or null when all code fences are closed.
 */
export function findOpenCodeFenceLang(source: string): string | null {
  const blocks = parseMarkdown(source);
  if (blocks.length === 0) return null;
  const last = blocks[blocks.length - 1];
  if (last.type === 'code' && last.unclosed) {
    return last.lang || 'text';
  }
  return null;
}

/**
 * Builds an explicit continuation prompt targeting a specific truncated turn so follow-ups
 * preserve the original prompt + cutoff tail even outside bounded conversation history.
 */
export function buildContinuationPrompt(
  originalPrompt: string,
  truncatedAnswer: string,
  tailMaxChars = 3200
): { prompt: string; openFenceLang: string | null } {
  const cleanOriginal = String(originalPrompt || '').trim();
  const fullAnswer = String(truncatedAnswer || '');
  const tail = fullAnswer.length > tailMaxChars ? fullAnswer.slice(-tailMaxChars) : fullAnswer;
  const openFenceLang = findOpenCodeFenceLang(fullAnswer);

  const fenceGuidance = openFenceLang
    ? `\n- IMPORTANT: Your previous output stopped inside an unclosed \`\`\`${openFenceLang} code block. Open your reply immediately with \`\`\`${openFenceLang} on its own line and continue from the exact cutoff line below without repeating already written lines.`
    : '\n- Continue immediately from the exact cutoff point below without repeating already written sections.';

  const prompt = [
    'Continue the truncated response below from where it stopped at the output token limit.',
    '',
    'Original user prompt:',
    cleanOriginal,
    '',
    'Exact cutoff tail of previous answer:',
    '<<<CUTOFF_TAIL',
    tail,
    'CUTOFF_TAIL',
    '',
    `Instructions:${fenceGuidance}`,
  ].join('\n');

  return { prompt, openFenceLang };
}

/**
 * Ensures a continuation reply following a mid-code-fence cutoff still renders cleanly in Markdown
 * even if the model omits repeating the opening ```lang fence.
 */
export function normalizeFenceContinuation(reply: string, openFenceLang: string | null): string {
  const raw = String(reply || '');
  if (!openFenceLang || !raw.trim()) return raw;
  if (/^\s*```/.test(raw)) return raw;
  return `\`\`\`${openFenceLang}\n${raw.replace(/^\n+/, '')}`;
}
