import fs from 'fs';
import path from 'path';
import type {
  WorkspaceCitation,
  WorkspaceProjectSummary,
  WorkspaceSearchResult,
  WorkspaceTreeEntry,
} from '../../shared/types';

interface IndexedDocument {
  relativePath: string;
  absolutePath: string;
  name: string;
  sizeBytes: number;
  extension: string;
  lines: string[];
  lowerContent: string;
}

const SKIPPED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'dist-electron',
  'release',
  'build',
  '.next',
  '.cache',
  '.orchestrator',
  '__pycache__',
  '.venv',
  'venv',
]);

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.mdx',
  '.txt',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.json',
  '.yaml',
  '.yml',
  '.toml',
  '.ini',
  '.css',
  '.scss',
  '.html',
  '.htm',
  '.svg',
  '.xml',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cs',
  '.rb',
  '.php',
  '.sh',
  '.bash',
  '.zsh',
  '.sql',
  '.env.example',
]);

const MAX_FILES = 1500;
const MAX_FILE_BYTES = 512 * 1024;

function isIndexableFilename(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === 'dockerfile' || lower === 'makefile' || lower === 'readme' || lower === 'license') {
    return true;
  }
  const ext = path.extname(lower);
  return TEXT_EXTENSIONS.has(ext);
}

function tokenizeQuery(query: string): string[] {
  const matches = query.toLowerCase().match(/[\p{L}\p{N}_./-]{2,}/gu) || [];
  const deduped: string[] = [];
  for (const token of matches) {
    if (!deduped.includes(token)) deduped.push(token);
  }
  return deduped.slice(0, 12);
}

/**
 * Offline, path-confined full-text project indexer for cited local codebase & notes Q&A.
 */
export class ProjectIndexService {
  private rootPath: string | null = null;
  private documents: IndexedDocument[] = [];
  private skippedFiles = 0;
  private indexedAt = '';

  public getSummary(): WorkspaceProjectSummary | null {
    if (!this.rootPath) return null;
    return {
      rootPath: this.rootPath,
      name: path.basename(this.rootPath) || this.rootPath,
      indexedFiles: this.documents.length,
      skippedFiles: this.skippedFiles,
      indexedAt: this.indexedAt,
    };
  }

  public clearProject(): null {
    this.rootPath = null;
    this.documents = [];
    this.skippedFiles = 0;
    this.indexedAt = '';
    return null;
  }

  /**
   * Opens and indexes a local folder synchronously with bounded memory and symlink/traversal guards.
   */
  public openProject(dirPath: string): WorkspaceProjectSummary {
    if (!dirPath || typeof dirPath !== 'string' || !fs.existsSync(dirPath)) {
      throw new Error('Selected project folder does not exist.');
    }
    const stat = fs.statSync(dirPath);
    if (!stat.isDirectory()) {
      throw new Error('Selected project path is not a directory.');
    }

    const canonicalRoot = fs.realpathSync(dirPath);
    const docs: IndexedDocument[] = [];
    let skipped = 0;

    const walk = (currentDir: string): void => {
      if (docs.length >= MAX_FILES) return;
      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(currentDir, { withFileTypes: true });
      } catch {
        skipped += 1;
        return;
      }

      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const entry of entries) {
        if (docs.length >= MAX_FILES) break;
        if (entry.name.startsWith('.') && entry.name !== '.env.example') {
          if (entry.isDirectory() || SKIPPED_DIRS.has(entry.name)) continue;
        }
        const fullPath = path.join(currentDir, entry.name);
        if (entry.isSymbolicLink()) {
          skipped += 1;
          continue;
        }
        if (entry.isDirectory()) {
          if (!SKIPPED_DIRS.has(entry.name)) {
            walk(fullPath);
          }
          continue;
        }
        if (!entry.isFile() || !isIndexableFilename(entry.name)) {
          skipped += 1;
          continue;
        }

        try {
          const fileStat = fs.statSync(fullPath);
          if (fileStat.size > MAX_FILE_BYTES) {
            skipped += 1;
            continue;
          }
          const raw = fs.readFileSync(fullPath);
          // Skip binary files containing NUL bytes.
          if (raw.includes(0)) {
            skipped += 1;
            continue;
          }
          const text = raw.toString('utf-8').replace(/\r\n/g, '\n');
          const rel = path.relative(canonicalRoot, fullPath).split(path.sep).join('/');
          docs.push({
            relativePath: rel,
            absolutePath: fullPath,
            name: entry.name,
            sizeBytes: fileStat.size,
            extension: path.extname(entry.name).toLowerCase(),
            lines: text.split('\n'),
            lowerContent: text.toLowerCase(),
          });
        } catch {
          skipped += 1;
        }
      }
    };

    walk(canonicalRoot);
    this.rootPath = canonicalRoot;
    this.documents = docs;
    this.skippedFiles = skipped;
    this.indexedAt = new Date().toISOString();

    return this.getSummary()!;
  }

  public listFiles(filter = ''): WorkspaceTreeEntry[] {
    const q = filter.trim().toLowerCase();
    return this.documents
      .filter((doc) => !q || doc.relativePath.toLowerCase().includes(q))
      .map((doc) => ({
        relativePath: doc.relativePath,
        name: doc.name,
        sizeBytes: doc.sizeBytes,
        extension: doc.extension,
      }));
  }

  /** Confines relative or absolute lookups strictly inside the opened project folder. */
  public resolveSafePath(inputPath: string): string | null {
    if (!this.rootPath || typeof inputPath !== 'string' || !inputPath.trim()) return null;
    const candidate = path.isAbsolute(inputPath)
      ? path.resolve(inputPath)
      : path.resolve(this.rootPath, inputPath);
    if (!fs.existsSync(candidate)) return null;
    try {
      const real = fs.realpathSync(candidate);
      const rel = path.relative(this.rootPath, real);
      if (rel === '' || rel.startsWith('..') || path.isAbsolute(rel)) return null;
      return real;
    } catch {
      return null;
    }
  }

  public readLines(
    filePathInput: string,
    startLine = 1,
    endLine?: number
  ): {
    ok: boolean;
    content?: string;
    relativePath?: string;
    startLine?: number;
    endLine?: number;
    totalLines?: number;
    error?: string;
  } {
    if (!this.rootPath) {
      return { ok: false, error: 'No project folder is open.' };
    }
    const resolved = this.resolveSafePath(filePathInput);
    if (!resolved) {
      return { ok: false, error: 'File path is missing or outside the active project folder.' };
    }

    try {
      const stat = fs.statSync(resolved);
      if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
        return { ok: false, error: 'Selected entry is not a readable text file.' };
      }
      const raw = fs.readFileSync(resolved, 'utf-8').replace(/\r\n/g, '\n');
      const allLines = raw.split('\n');
      const totalLines = allLines.length;
      const start = Math.max(1, Math.min(totalLines, Math.floor(startLine || 1)));
      const effectiveEnd = endLine ? Math.max(start, Math.min(totalLines, Math.floor(endLine))) : Math.min(totalLines, start + 119);
      const slice = allLines.slice(start - 1, effectiveEnd).join('\n');
      const relativePath = path.relative(this.rootPath, resolved).split(path.sep).join('/');

      return {
        ok: true,
        content: slice,
        relativePath,
        startLine: start,
        endLine: effectiveEnd,
        totalLines,
      };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to read file.' };
    }
  }

  public search(query: string, limit = 6): WorkspaceSearchResult {
    if (!this.rootPath) {
      return { rootPath: '', totalIndexedFiles: 0, citations: [] };
    }

    const tokens = tokenizeQuery(query);
    if (tokens.length === 0) {
      return { rootPath: this.rootPath, totalIndexedFiles: this.documents.length, citations: [] };
    }

    const normalizedPhrase = query.trim().toLowerCase();
    const scored: Array<{ doc: IndexedDocument; score: number; bestLine: number }> = [];

    for (const doc of this.documents) {
      const lowerRel = doc.relativePath.toLowerCase();
      let score = 0;

      if (normalizedPhrase.length >= 4 && doc.lowerContent.includes(normalizedPhrase)) {
        score += 14;
      }

      for (const token of tokens) {
        if (lowerRel.includes(token)) score += 6;
        let idx = doc.lowerContent.indexOf(token);
        let hits = 0;
        while (idx !== -1 && hits < 8) {
          hits += 1;
          idx = doc.lowerContent.indexOf(token, idx + token.length);
        }
        score += hits * 2;
      }

      if (score <= 0) continue;

      let bestLine = 1;
      let bestLineScore = -1;
      for (let i = 0; i < doc.lines.length; i += 1) {
        const lowerLine = doc.lines[i].toLowerCase();
        let lineScore = 0;
        for (const token of tokens) {
          if (lowerLine.includes(token)) lineScore += 2;
        }
        if (normalizedPhrase.length >= 4 && lowerLine.includes(normalizedPhrase)) {
          lineScore += 5;
        }
        if (lineScore > bestLineScore) {
          bestLineScore = lineScore;
          bestLine = i + 1;
        }
      }

      scored.push({ doc, score, bestLine });
    }

    scored.sort((a, b) => b.score - a.score || a.doc.relativePath.localeCompare(b.doc.relativePath));
    const top = scored.slice(0, Math.max(1, limit));

    const citations: WorkspaceCitation[] = top.map(({ doc, score, bestLine }, index) => {
      const startLine = Math.max(1, bestLine - 4);
      const endLine = Math.min(doc.lines.length, startLine + 24);
      const snippet = doc.lines.slice(startLine - 1, endLine).join('\n');
      return {
        id: `cit-${index + 1}-${doc.relativePath}:${startLine}`,
        relativePath: doc.relativePath,
        absolutePath: doc.absolutePath,
        startLine,
        endLine,
        snippet,
        score,
        sourceType: 'search',
      };
    });

    const contextPreview = citations
      .map((c) => `[${c.relativePath}:${c.startLine}-${c.endLine}]\n${c.snippet}`)
      .join('\n\n---\n\n');

    return {
      rootPath: this.rootPath,
      totalIndexedFiles: this.documents.length,
      citations,
      contextPreview,
    };
  }

  /**
   * Builds bounded context excerpts from explicit file attachments plus optional project search hits.
   */
  public buildContextBundle(options: {
    query: string;
    attachments?: string[];
    maxChars?: number;
  }): { citations: WorkspaceCitation[]; contextPreview: string; promptPrefix: string } {
    const maxChars = options.maxChars ?? 10_000;
    const citations: WorkspaceCitation[] = [];
    const seenPaths = new Set<string>();

    for (const rawAtt of options.attachments || []) {
      const candidate = this.resolveInsideProjectOrReadableFile(rawAtt);
      if (!candidate) continue;
      const rel = this.rootPath
        ? path.relative(this.rootPath, candidate).split(path.sep).join('/')
        : path.basename(candidate);
      if (seenPaths.has(candidate)) continue;
      seenPaths.add(candidate);

      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
        const raw = fs.readFileSync(candidate);
        if (raw.includes(0)) continue;
        const lines = raw.toString('utf-8').replace(/\r\n/g, '\n').split('\n');
        const endLine = Math.min(lines.length, 160);
        const snippet = lines.slice(0, endLine).join('\n');
        citations.push({
          id: `att-${citations.length + 1}-${rel}`,
          relativePath: rel,
          absolutePath: candidate,
          startLine: 1,
          endLine,
          snippet,
          sourceType: 'attachment',
        });
      } catch {}
    }

    if (this.rootPath && options.query.trim()) {
      const searchRes = this.search(options.query, 5);
      for (const hit of searchRes.citations) {
        if (seenPaths.has(hit.absolutePath)) continue;
        seenPaths.add(hit.absolutePath);
        citations.push(hit);
      }
    }

    const bounded: WorkspaceCitation[] = [];
    let usedChars = 0;
    for (const cit of citations) {
      const header = `[${cit.relativePath}:${cit.startLine}-${cit.endLine}]`;
      const remaining = maxChars - usedChars - header.length - 12;
      if (remaining <= 80) break;
      const clippedSnippet = cit.snippet.length <= remaining ? cit.snippet : `${cit.snippet.slice(0, remaining - 3)}...`;
      bounded.push({ ...cit, snippet: clippedSnippet });
      usedChars += header.length + clippedSnippet.length + 8;
    }

    const contextPreview = bounded
      .map((c) => `[${c.relativePath}:${c.startLine}-${c.endLine}]\n${c.snippet}`)
      .join('\n\n---\n\n');

    const promptPrefix = contextPreview
      ? `Use these verified local workspace excerpts when answering. Cite exact files and line ranges as [path:start-end] whenever you rely on them:\n\n${contextPreview}`
      : '';

    return {
      citations: bounded,
      contextPreview,
      promptPrefix,
    };
  }

  private resolveInsideProjectOrReadableFile(inputPath: string): string | null {
    if (typeof inputPath !== 'string' || !inputPath.trim()) return null;
    if (this.rootPath) {
      const inside = this.resolveSafePath(inputPath);
      if (inside) return inside;
    }
    if (path.isAbsolute(inputPath) && fs.existsSync(inputPath)) {
      try {
        const real = fs.realpathSync(inputPath);
        return fs.statSync(real).isFile() ? real : null;
      } catch {
        return null;
      }
    }
    return null;
  }
}
