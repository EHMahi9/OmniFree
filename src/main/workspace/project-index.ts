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

interface GitignoreRule {
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  regex: RegExp;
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
  '.env.sample',
  '.env.template',
]);

const SAFE_ENV_TEMPLATE_NAMES = new Set(['.env.example', '.env.sample', '.env.template']);

const SENSITIVE_BASENAMES = new Set([
  '.npmrc',
  '.pypirc',
  '.netrc',
  '.git-credentials',
  '.dockercfg',
  'billing_status.json',
  'omnifree-secrets.json',
  'id_rsa',
  'id_dsa',
  'id_ecdsa',
  'id_ed25519',
]);

const SENSITIVE_EXTENSIONS = new Set(['.pem', '.key', '.p12', '.pfx', '.jks', '.keystore']);

const MAX_FILES = 1500;
const MAX_FILE_BYTES = 512 * 1024;

/**
 * Returns true if a file or directory path holds environment variables, credentials, keys,
 * or private runtime state that must never leak into search/indexing or outbound prompts.
 */
export function isSensitivePath(relOrName: string): boolean {
  const normalized = relOrName.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/').filter(Boolean);
  for (const seg of segments) {
    const lower = seg.toLowerCase();
    if (SKIPPED_DIRS.has(seg) || lower === '.git' || lower === '.orchestrator') return true;
    if (SENSITIVE_BASENAMES.has(lower)) return true;
    if (lower.startsWith('.env') && !SAFE_ENV_TEMPLATE_NAMES.has(lower)) return true;
    if (lower.startsWith('id_rsa') || lower.startsWith('id_ed25519')) return true;
    if (/^(secret|secrets|credentials|service[-_]?account)\b.*\.(json|ya?ml|toml|txt|ini)$/i.test(lower)) {
      return true;
    }
    const ext = path.extname(lower);
    if (SENSITIVE_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

function globToRegex(glob: string): RegExp {
  let out = '';
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === '*') {
      if (glob[i + 1] === '*') {
        out += '.*';
        i += 1;
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }
  return new RegExp(`^${out}(?:/.*)?$`);
}

function parseGitignoreRules(gitignorePath: string): GitignoreRule[] {
  if (!fs.existsSync(gitignorePath)) return [];
  try {
    const raw = fs.readFileSync(gitignorePath, 'utf-8').replace(/\r\n/g, '\n');
    const rules: GitignoreRule[] = [];
    for (const rawLine of raw.split('\n')) {
      const trimmed = rawLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      let pattern = trimmed;
      let negated = false;
      if (pattern.startsWith('!')) {
        negated = true;
        pattern = pattern.slice(1).trim();
      }
      if (!pattern) continue;
      const dirOnly = pattern.endsWith('/');
      if (dirOnly) pattern = pattern.slice(0, -1);
      const anchored = pattern.startsWith('/');
      if (anchored) pattern = pattern.slice(1);
      if (!pattern) continue;

      const hasSlash = pattern.includes('/');
      const effectivePattern = anchored || hasSlash ? pattern : `(?:.+/)?${pattern}`;
      let regexBody = '';
      if (!anchored && !hasSlash) {
        const baseRe = globToRegex(pattern).source.slice(1); // strip ^
        regexBody = `^(?:.+/)?${baseRe}`;
      } else {
        regexBody = globToRegex(pattern).source;
      }
      void effectivePattern;
      rules.push({
        negated,
        dirOnly,
        anchored,
        regex: new RegExp(regexBody),
      });
    }
    return rules;
  } catch {
    return [];
  }
}

function matchesGitignore(rules: GitignoreRule[], relPath: string, isDir: boolean): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  let ignored = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir && !normalized.includes('/')) continue;
    if (rule.regex.test(normalized)) {
      ignored = !rule.negated;
    }
  }
  return ignored;
}

function isIndexableFilename(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === 'dockerfile' || lower === 'makefile' || lower === 'readme' || lower === 'license') {
    return true;
  }
  const ext = path.extname(lower);
  return TEXT_EXTENSIONS.has(ext);
}

export function tokenizeQuery(query: string): string[] {
  const normalized = String(query || '').normalize('NFC').toLowerCase();
  const matches = normalized.match(/[\p{L}\p{M}\p{N}_./-]{2,}/gu) || [];
  const deduped: string[] = [];
  for (const token of matches) {
    if (!deduped.includes(token)) deduped.push(token);
  }
  return deduped.slice(0, 12);
}

export function normalizeProjectRoot(dirPath?: string | null): string | undefined {
  if (typeof dirPath !== 'string' || !dirPath.trim()) return undefined;
  const resolved = path.resolve(dirPath.trim());
  try {
    if (fs.existsSync(resolved)) {
      return fs.realpathSync(resolved);
    }
  } catch {}
  return resolved;
}

/**
 * Offline, path-confined full-text project indexer that enforces .gitignore exclusions,
 * blocks secret/env files, and restricts outside-project reads strictly to picker-authorized paths.
 */
export class ProjectIndexService {
  private rootPath: string | null = null;
  private documents: IndexedDocument[] = [];
  private gitignoreRules: GitignoreRule[] = [];
  private authorizedAttachments = new Set<string>();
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
    this.gitignoreRules = [];
    this.skippedFiles = 0;
    this.indexedAt = '';
    return null;
  }

  /**
   * Validates any file path (attachment or memory source) checking raw + realpath sensitive segments
   * as well as active project .gitignore exclusions when resolving inside or adjacent to a repo.
   */
  public validateExternalOrRepoPath(rawPath: string): { ok: boolean; canonicalPath?: string; reason?: string } {
    if (typeof rawPath !== 'string' || !rawPath.trim()) {
      return { ok: false, reason: 'Empty file path.' };
    }
    const resolvedInput = path.isAbsolute(rawPath)
      ? path.resolve(rawPath)
      : this.rootPath
        ? path.resolve(this.rootPath, rawPath)
        : path.resolve(rawPath);

    if (isSensitivePath(rawPath) || isSensitivePath(resolvedInput)) {
      return { ok: false, reason: 'Path matches a restricted sensitive file or directory.' };
    }
    if (!fs.existsSync(resolvedInput)) {
      return { ok: false, reason: 'File does not exist.' };
    }
    try {
      const real = fs.realpathSync(resolvedInput);
      if (!fs.statSync(real).isFile()) {
        return { ok: false, reason: 'Selected path is not a regular file.' };
      }
      if (isSensitivePath(real)) {
        return { ok: false, reason: 'Resolved symlink target points to a sensitive file or directory.' };
      }

      if (this.rootPath) {
        const relReal = path.relative(this.rootPath, real).split(path.sep).join('/');
        if (relReal && !relReal.startsWith('..') && !path.isAbsolute(relReal)) {
          if (this.isExcludedRelativePath(relReal, false)) {
            return { ok: false, reason: 'Resolved path is excluded by .gitignore or sensitive path rules.' };
          }
        }
        const relInput = path.relative(this.rootPath, resolvedInput).split(path.sep).join('/');
        if (relInput && !relInput.startsWith('..') && !path.isAbsolute(relInput)) {
          if (this.isExcludedRelativePath(relInput, false)) {
            return { ok: false, reason: 'Path is excluded by .gitignore or sensitive path rules.' };
          }
        }
      }

      // Also check any .gitignore in immediate or parent ancestors up to 3 levels for external symlinks.
      let probeDir = path.dirname(real);
      for (let depth = 0; depth < 3; depth += 1) {
        const giPath = path.join(probeDir, '.gitignore');
        if (fs.existsSync(giPath)) {
          const repoRules = parseGitignoreRules(giPath);
          const relToRepo = path.relative(probeDir, real).split(path.sep).join('/');
          if (relToRepo && !relToRepo.startsWith('..') && matchesGitignore(repoRules, relToRepo, false)) {
            return { ok: false, reason: 'Resolved path is excluded by its repository .gitignore.' };
          }
          break;
        }
        const parent = path.dirname(probeDir);
        if (!parent || parent === probeDir) break;
        probeDir = parent;
      }

      return { ok: true, canonicalPath: real };
    } catch {
      return { ok: false, reason: 'Failed to resolve file path safely.' };
    }
  }

  /** Registers files explicitly selected by the user through the main-process OS file dialog. */
  public authorizeAttachments(filePaths: string[]): string[] {
    const accepted: string[] = [];
    for (const rawPath of filePaths) {
      const check = this.validateExternalOrRepoPath(rawPath);
      if (!check.ok || !check.canonicalPath) continue;
      this.authorizedAttachments.add(check.canonicalPath);
      accepted.push(check.canonicalPath);
    }
    return accepted;
  }

  public isAuthorizedAttachment(filePath: string): boolean {
    try {
      const real = fs.realpathSync(filePath);
      return this.authorizedAttachments.has(real);
    } catch {
      return false;
    }
  }

  public isExcludedRelativePath(relPath: string, isDir = false): boolean {
    if (isSensitivePath(relPath)) return true;
    return matchesGitignore(this.gitignoreRules, relPath, isDir);
  }

  /** Opens and indexes a local folder synchronously while respecting .gitignore and secret exclusions. */
  public openProject(dirPath: string): WorkspaceProjectSummary {
    if (!dirPath || typeof dirPath !== 'string' || !fs.existsSync(dirPath)) {
      throw new Error('Selected project folder does not exist.');
    }
    const stat = fs.statSync(dirPath);
    if (!stat.isDirectory()) {
      throw new Error('Selected project path is not a directory.');
    }

    const canonicalRoot = fs.realpathSync(dirPath);
    const rules = parseGitignoreRules(path.join(canonicalRoot, '.gitignore'));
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
        const fullPath = path.join(currentDir, entry.name);
        if (entry.isSymbolicLink()) {
          skipped += 1;
          continue;
        }
        const rel = path.relative(canonicalRoot, fullPath).split(path.sep).join('/');

        if (entry.isDirectory()) {
          if (SKIPPED_DIRS.has(entry.name) || matchesGitignore(rules, rel, true) || isSensitivePath(rel)) {
            skipped += 1;
            continue;
          }
          walk(fullPath);
          continue;
        }

        if (!entry.isFile()) {
          skipped += 1;
          continue;
        }

        if (isSensitivePath(rel) || matchesGitignore(rules, rel, false) || !isIndexableFilename(entry.name)) {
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
          if (raw.includes(0)) {
            skipped += 1;
            continue;
          }
          const text = raw.toString('utf-8').replace(/\r\n/g, '\n');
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
    this.gitignoreRules = rules;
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

  /**
   * Confines lookups inside the opened project folder AND enforces secret/.gitignore exclusions.
   */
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
      const posixRel = rel.split(path.sep).join('/');
      if (this.isExcludedRelativePath(posixRel, false)) return null;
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
      return { ok: false, error: 'File path is excluded (ignored/secret) or outside the active project folder.' };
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
      const effectiveEnd = endLine
        ? Math.max(start, Math.min(totalLines, Math.floor(endLine)))
        : Math.min(totalLines, start + 119);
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
   * Builds bounded context excerpts from project-internal files or explicitly picker-authorized external files.
   * Excludes secret/ignored files unless unauthorized attempts are skipped and reported in excludedPaths.
   */
  public buildContextBundle(options: {
    query: string;
    attachments?: string[];
    includeProjectSearch?: boolean;
    maxChars?: number;
  }): {
    citations: WorkspaceCitation[];
    contextPreview: string;
    promptPrefix: string;
    excludedPaths: string[];
  } {
    const maxChars = options.maxChars ?? 10_000;
    const citations: WorkspaceCitation[] = [];
    const excludedPaths: string[] = [];
    const seenPaths = new Set<string>();

    for (const rawAtt of options.attachments || []) {
      const candidate = this.resolveAttachmentPath(rawAtt);
      if (!candidate) {
        if (typeof rawAtt === 'string' && rawAtt.trim()) excludedPaths.push(rawAtt);
        continue;
      }
      const rel = this.rootPath
        ? (() => {
            const r = path.relative(this.rootPath, candidate).split(path.sep).join('/');
            return r.startsWith('..') || path.isAbsolute(r) ? path.basename(candidate) : r;
          })()
        : path.basename(candidate);
      if (seenPaths.has(candidate)) continue;
      seenPaths.add(candidate);

      try {
        const stat = fs.statSync(candidate);
        if (!stat.isFile() || stat.size > MAX_FILE_BYTES) {
          excludedPaths.push(rawAtt);
          continue;
        }
        const raw = fs.readFileSync(candidate);
        if (raw.includes(0)) {
          excludedPaths.push(rawAtt);
          continue;
        }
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
      } catch {
        excludedPaths.push(rawAtt);
      }
    }

    if (options.includeProjectSearch !== false && this.rootPath && options.query.trim()) {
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
      excludedPaths,
    };
  }

  public previewContext(options: {
    query: string;
    attachments?: string[];
    includeProjectSearch?: boolean;
  }): WorkspaceSearchResult & { excludedPaths: string[] } {
    const bundle = this.buildContextBundle(options);
    return {
      rootPath: this.rootPath || '',
      totalIndexedFiles: this.documents.length,
      citations: bundle.citations,
      contextPreview: bundle.contextPreview,
      excludedPaths: bundle.excludedPaths,
    };
  }

  private resolveAttachmentPath(inputPath: string): string | null {
    if (typeof inputPath !== 'string' || !inputPath.trim()) return null;
    if (this.rootPath) {
      const inside = this.resolveSafePath(inputPath);
      if (inside) return inside;
    }
    // External files (or excluded paths) are strictly gated behind main-process file-picker authorization
    // AND full raw/realpath sensitive + .gitignore validation.
    const check = this.validateExternalOrRepoPath(inputPath);
    if (!check.ok || !check.canonicalPath) return null;
    if (!this.authorizedAttachments.has(check.canonicalPath)) return null;
    return check.canonicalPath;
  }
}
