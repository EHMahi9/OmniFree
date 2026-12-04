import type { ArtifactKind } from './types';

export interface ExtractedArtifactCandidate {
  title: string;
  kind: ArtifactKind;
  language?: string;
  content: string;
}

/**
 * Extracts structured, inspectable artifacts (diffs, substantial code blocks, tables, or full markdown)
 * from a model answer without altering the transcript text.
 */
export function extractArtifactsFromMarkdown(
  markdown: string,
  defaultTitle = 'Answer Note'
): ExtractedArtifactCandidate[] {
  const source = String(markdown || '').replace(/\r\n/g, '\n').trim();
  if (!source) return [];

  const results: ExtractedArtifactCandidate[] = [];
  const fenceRegex = /```([a-zA-Z0-9_+-]*)\n([\s\S]*?)```/g;
  let match: RegExpExecArray | null;
  let blockIndex = 0;

  while ((match = fenceRegex.exec(source)) !== null) {
    const lang = (match[1] || '').trim().toLowerCase();
    const content = (match[2] || '').trimEnd();
    const lineCount = content ? content.split('\n').length : 0;
    if (!content) continue;

    blockIndex += 1;
    if (lang === 'diff' || lang === 'patch') {
      results.push({
        title: `Proposed Patch ${blockIndex}`,
        kind: 'diff',
        language: 'diff',
        content,
      });
    } else if (lineCount >= 4) {
      results.push({
        title: lang ? `${lang.toUpperCase()} Snippet ${blockIndex}` : `Code Block ${blockIndex}`,
        kind: 'code',
        language: lang || 'text',
        content,
      });
    }
  }

  // Extract GFM table blocks (>= 3 lines with pipe separators).
  const lines = source.split('\n');
  let tableIndex = 0;
  for (let i = 0; i < lines.length; i += 1) {
    if (!lines[i].trim().startsWith('|') || i + 2 >= lines.length) continue;
    const sep = lines[i + 1].trim();
    if (!/^\|?[\s:|-]+\|/.test(sep)) continue;
    const end = (() => {
      let cursor = i + 2;
      while (cursor < lines.length && lines[cursor].trim().startsWith('|')) {
        cursor += 1;
      }
      return cursor;
    })();
    if (end - i >= 3) {
      tableIndex += 1;
      results.push({
        title: `Comparison Table ${tableIndex}`,
        kind: 'table',
        content: lines.slice(i, end).join('\n'),
      });
      i = end - 1;
    }
  }

  // Always allow saving the full response as a clean Markdown document artifact.
  const firstHeading = lines.find((l) => /^#{1,3}\s+/.test(l.trim()));
  const derivedTitle = firstHeading
    ? firstHeading.replace(/^#{1,3}\s+/, '').trim().slice(0, 60)
    : defaultTitle;

  results.unshift({
    title: derivedTitle || defaultTitle,
    kind: 'markdown',
    content: source,
  });

  return results;
}
