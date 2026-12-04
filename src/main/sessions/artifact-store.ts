import fs from 'fs';
import { randomUUID } from 'crypto';
import path from 'path';
import type { ArtifactKind, WorkspaceArtifact } from '../../shared/types';

/**
 * Atomic, path-safe store for editable Inspector artifacts and their version history per chat session.
 */
export class ArtifactStore {
  private readonly artifactsDir: string;

  constructor(storageRoot: string) {
    this.artifactsDir = path.basename(storageRoot) === 'artifacts'
      ? storageRoot
      : path.join(storageRoot, 'artifacts');
    this.ensureDirectory();
  }

  private ensureDirectory(): void {
    if (!fs.existsSync(this.artifactsDir)) {
      fs.mkdirSync(this.artifactsDir, { recursive: true });
    }
  }

  private sessionArtifactFile(sessionId: string): string | null {
    if (typeof sessionId !== 'string' || !sessionId || sessionId.startsWith('.') || /[<>:"/\\|?*\x00-\x1f]/.test(sessionId)) {
      return null;
    }
    return path.join(this.artifactsDir, `${sessionId}.json`);
  }

  public listArtifacts(sessionId: string): WorkspaceArtifact[] {
    this.ensureDirectory();
    const filePath = this.sessionArtifactFile(sessionId);
    if (!filePath || !fs.existsSync(filePath)) return [];
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private writeArtifacts(sessionId: string, list: WorkspaceArtifact[]): void {
    this.ensureDirectory();
    const filePath = this.sessionArtifactFile(sessionId);
    if (!filePath) throw new Error('Invalid session ID for artifact storage.');
    const tmp = `${filePath}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(list, null, 2), { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tmp, filePath);
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  }

  public saveArtifact(input: {
    id?: string;
    sessionId: string;
    turnId?: string;
    title: string;
    kind: ArtifactKind;
    language?: string;
    content: string;
    note?: string;
  }): WorkspaceArtifact {
    const existing = this.listArtifacts(input.sessionId);
    const now = new Date().toISOString();
    const targetId = input.id && input.id.trim() ? input.id.trim() : `artifact-${randomUUID()}`;
    const idx = existing.findIndex((item) => item.id === targetId);

    if (idx !== -1) {
      const prev = existing[idx];
      const nextVersion = {
        versionId: `v-${prev.versions.length + 1}-${randomUUID().slice(0, 6)}`,
        timestamp: now,
        content: input.content,
        note: input.note || 'Updated in Inspector',
      };
      const updated: WorkspaceArtifact = {
        ...prev,
        title: input.title || prev.title,
        kind: input.kind || prev.kind,
        language: input.language ?? prev.language,
        content: input.content,
        updatedAt: now,
        versions: [...prev.versions, nextVersion],
      };
      existing[idx] = updated;
      this.writeArtifacts(input.sessionId, existing);
      return updated;
    }

    const created: WorkspaceArtifact = {
      id: targetId,
      sessionId: input.sessionId,
      turnId: input.turnId,
      title: input.title.trim() || 'Untitled Artifact',
      kind: input.kind,
      language: input.language,
      content: input.content,
      createdAt: now,
      updatedAt: now,
      versions: [
        {
          versionId: `v-1-${randomUUID().slice(0, 6)}`,
          timestamp: now,
          content: input.content,
          note: input.note || 'Initial snapshot',
        },
      ],
    };
    this.writeArtifacts(input.sessionId, [created, ...existing]);
    return created;
  }

  public deleteArtifact(sessionId: string, artifactId: string): boolean {
    const existing = this.listArtifacts(sessionId);
    const next = existing.filter((item) => item.id !== artifactId);
    if (next.length === existing.length) return false;
    this.writeArtifacts(sessionId, next);
    return true;
  }
}
