import fs from 'fs';
import { randomUUID } from 'crypto';
import path from 'path';
import type { UniversalChatSession, CouncilTurn } from '../../shared/types';

export class SessionManager {
  private sessionsDir: string;
  private migrationManifestPath: string;

  constructor(storageRoot: string, legacySessionsDir?: string) {
    this.sessionsDir = path.basename(storageRoot) === 'sessions'
      ? storageRoot
      : path.join(storageRoot, 'sessions');
    this.migrationManifestPath = path.join(this.sessionsDir, '.migrated.json');
    this.ensureDirectory();
    if (legacySessionsDir) {
      this.migrateLegacySessions(legacySessionsDir);
    }
  }

  private loadMigratedSet(): Set<string> {
    try {
      if (fs.existsSync(this.migrationManifestPath)) {
        const parsed = JSON.parse(fs.readFileSync(this.migrationManifestPath, 'utf-8'));
        if (Array.isArray(parsed)) {
          return new Set(parsed.map((item) => String(item)));
        }
      }
    } catch {}
    return new Set<string>();
  }

  private saveMigratedSet(set: Set<string>): void {
    try {
      const tmp = `${this.migrationManifestPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(Array.from(set).sort(), null, 2), 'utf-8');
      fs.renameSync(tmp, this.migrationManifestPath);
    } catch (err) {
      console.error('[SessionManager] Failed to update migration manifest:', err);
    }
  }

  private migrateLegacySessions(legacyDir: string): void {
    try {
      if (path.resolve(legacyDir) === path.resolve(this.sessionsDir)) return;
      if (!fs.existsSync(legacyDir)) return;
      const migrated = this.loadMigratedSet();
      let changed = false;

      for (const file of fs.readdirSync(legacyDir)) {
        if (!file.endsWith('.json') || file.startsWith('.')) continue;
        if (migrated.has(file)) continue;

        const src = path.join(legacyDir, file);
        const dest = path.join(this.sessionsDir, file);
        if (!fs.existsSync(dest)) {
          fs.copyFileSync(src, dest);
        }
        migrated.add(file);
        changed = true;
      }

      if (changed) {
        this.saveMigratedSet(migrated);
      }
    } catch (err) {
      console.error('[SessionManager] Failed to preserve legacy sessions:', err);
    }
  }

  private ensureDirectory(): void {
    if (!fs.existsSync(this.sessionsDir)) {
      fs.mkdirSync(this.sessionsDir, { recursive: true });
    }
  }

  public listSessions(): Array<{ id: string; title: string; projectPath?: string; createdAt: string; updatedAt: string; turnCount: number }> {
    this.ensureDirectory();
    try {
      const files = fs.readdirSync(this.sessionsDir).filter((f) => f.endsWith('.json') && !f.startsWith('.'));
      const list = files.map((file) => {
        try {
          const filePath = path.join(this.sessionsDir, file);
          const raw = fs.readFileSync(filePath, 'utf-8');
          const data: UniversalChatSession = JSON.parse(raw);
          if (this.sessionFile(data?.id) !== filePath || !Array.isArray(data.turns)) return null;
          return {
            id: data.id,
            title: data.title || 'Untitled Session',
            projectPath: data.projectPath,
            createdAt: data.createdAt,
            updatedAt: data.updatedAt || data.createdAt,
            turnCount: Array.isArray(data.turns) ? data.turns.length : 0,
          };
        } catch {
          return null;
        }
      }).filter(Boolean) as Array<{ id: string; title: string; projectPath?: string; createdAt: string; updatedAt: string; turnCount: number }>;

      return list.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    } catch (err) {
      console.error('[SessionManager] Failed to list sessions:', err);
      return [];
    }
  }

  private sessionFile(id: string): string | null {
    if (typeof id !== 'string' || !id || id.startsWith('.') || /[<>:"/\\|?*\x00-\x1f]/.test(id)) return null;
    return path.join(this.sessionsDir, `${id}.json`);
  }

  public getSession(id: string): UniversalChatSession | null {
    this.ensureDirectory();
    const filePath = this.sessionFile(id);
    if (!filePath || !fs.existsSync(filePath)) return null;

    try {
      const raw = fs.readFileSync(filePath, 'utf-8');
      const session = JSON.parse(raw) as UniversalChatSession;
      return session?.id === id && Array.isArray(session.turns) ? session : null;
    } catch (err) {
      console.error(`[SessionManager] Failed to load session ${id}:`, err);
      return null;
    }
  }

  private normalizeProject(projectPath?: string | null): string | undefined {
    if (typeof projectPath !== 'string' || !projectPath.trim()) return undefined;
    const resolved = path.resolve(projectPath.trim());
    try {
      if (fs.existsSync(resolved)) {
        return fs.realpathSync(resolved);
      }
    } catch {}
    return resolved;
  }

  public createSession(title = 'New Discussion', projectPath?: string): UniversalChatSession {
    this.ensureDirectory();
    const now = new Date().toISOString();
    const id = `session-${randomUUID()}`;
    const newSession: UniversalChatSession = {
      id,
      title,
      projectPath: this.normalizeProject(projectPath),
      createdAt: now,
      updatedAt: now,
      turns: [],
    };

    this.saveSession(newSession);
    return newSession;
  }

  public linkSessionProject(id: string, projectPath: string | null): UniversalChatSession | null {
    const session = this.getSession(id);
    if (!session) return null;
    session.projectPath = this.normalizeProject(projectPath);
    this.saveSession(session);
    return session;
  }

  public saveSession(session: UniversalChatSession): void {
    this.ensureDirectory();
    session.updatedAt = new Date().toISOString();
    const filePath = this.sessionFile(session.id);
    if (!filePath) throw new Error('Invalid session ID.');
    const tmp = `${filePath}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(session, null, 2), { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tmp, filePath);
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  }

  public appendTurn(sessionId: string, turn: CouncilTurn): UniversalChatSession | null {
    const session = this.getSession(sessionId);
    if (!session) return null;

    session.turns.push(turn);
    if (session.turns.length === 1 && (!session.title || session.title === 'New Discussion')) {
      // Auto-title from the first prompt
      session.title = turn.userPrompt.slice(0, 48) + (turn.userPrompt.length > 48 ? '...' : '');
    }

    this.saveSession(session);
    return session;
  }

  public updateTurn(sessionId: string, updatedTurn: CouncilTurn): UniversalChatSession | null {
    const session = this.getSession(sessionId);
    if (!session) return null;

    const idx = session.turns.findIndex((t) => t.id === updatedTurn.id);
    if (idx !== -1) {
      session.turns[idx] = updatedTurn;
      this.saveSession(session);
    }
    return session;
  }

  public renameSession(id: string, newTitle: string): boolean {
    const session = this.getSession(id);
    if (!session) return false;

    session.title = newTitle;
    this.saveSession(session);
    return true;
  }

  public deleteSession(id: string): boolean {
    this.ensureDirectory();
    const filePath = this.sessionFile(id);
    if (filePath && fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
        return true;
      } catch (err) {
        console.error(`[SessionManager] Failed to delete session ${id}:`, err);
        return false;
      }
    }
    return false;
  }
}
