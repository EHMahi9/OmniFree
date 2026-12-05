import fs from 'fs';
import path from 'path';

export type SecretKeyName = 'groqApiKey' | 'openrouterApiKey' | 'customApiKey';

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  getSelectedStorageBackend?(): string;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

export interface SecretStorageStatus {
  persistent: boolean;
  backend: string;
  warning?: string;
}

export interface SecretStoreOptions {
  storageDir: string;
  platform?: NodeJS.Platform;
  safeStorage?: SafeStorageLike | null;
  deferInit?: boolean;
}

function resolveElectronSafeStorage(): SafeStorageLike | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const electron = require('electron');
    return electron?.safeStorage || null;
  } catch {
    return null;
  }
}

export function maskSecret(value?: string): string {
  const trimmed = (value || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

export function normalizeSecretInput(value: unknown): string {
  if (typeof value !== 'string') return '';
  const key = value.trim();
  return key.includes('...') ? '' : key;
}

export class SecretStore {
  private readonly secretsFile: string;
  private readonly platform: NodeJS.Platform;
  private readonly safeStorageOverride?: SafeStorageLike | null;
  private safeStorage: SafeStorageLike | null = null;
  private readonly memoryKeys = new Map<SecretKeyName, string>();
  private status: SecretStorageStatus = {
    persistent: false,
    backend: 'pending',
    warning: 'Secure storage has not initialized yet.',
  };
  private initialized = false;

  constructor(options: SecretStoreOptions) {
    this.secretsFile = path.join(options.storageDir, 'omnifree-secrets.json');
    this.platform = options.platform ?? process.platform;
    this.safeStorageOverride = options.safeStorage;
    if (!options.deferInit) {
      this.initialize();
    }
  }

  /**
   * Evaluates OS keyring availability and loads persisted secrets.
   * Must be called after Electron app.whenReady() in desktop runtime.
   */
  public initialize(): SecretStorageStatus {
    if (this.initialized) {
      return this.getStatus();
    }
    this.initialized = true;
    this.safeStorage = this.safeStorageOverride === undefined
      ? resolveElectronSafeStorage()
      : this.safeStorageOverride;
    this.status = this.evaluateBackend();
    if (this.status.persistent) {
      this.loadPersisted();
    }
    return this.getStatus();
  }

  public isInitialized(): boolean {
    return this.initialized;
  }

  private evaluateBackend(): SecretStorageStatus {
    if (!this.safeStorage || typeof this.safeStorage.isEncryptionAvailable !== 'function') {
      return {
        persistent: false,
        backend: 'unavailable',
        warning: 'OS secure storage is unavailable. API keys are kept in memory for this session only.',
      };
    }

    const available = Boolean(this.safeStorage.isEncryptionAvailable());
    const backend = typeof this.safeStorage.getSelectedStorageBackend === 'function'
      ? String(this.safeStorage.getSelectedStorageBackend() || 'unknown')
      : (available ? 'os_keyring' : 'unavailable');

    const weakLinuxBackend = this.platform === 'linux' && (backend === 'basic_text' || backend === 'unknown');
    if (!available || weakLinuxBackend) {
      return {
        persistent: false,
        backend,
        warning: `OS keyring backend unavailable (${backend}). API keys are kept in memory for this session only and not saved to disk.`,
      };
    }

    return { persistent: true, backend };
  }

  public getStatus(): SecretStorageStatus {
    return { ...this.status };
  }

  public isPersistent(): boolean {
    return this.status.persistent;
  }

  public getSecret(name: SecretKeyName): string {
    return this.memoryKeys.get(name) || '';
  }

  public hasSecret(name: SecretKeyName): boolean {
    return this.getSecret(name).length > 0;
  }

  public getMasked(name: SecretKeyName): string {
    return maskSecret(this.getSecret(name));
  }

  public setSecret(name: SecretKeyName, rawValue: string): { ok: boolean; persisted: boolean } {
    const clean = normalizeSecretInput(rawValue);
    if (!clean) {
      this.memoryKeys.delete(name);
    } else {
      this.memoryKeys.set(name, clean);
    }

    if (!this.status.persistent) {
      return { ok: true, persisted: false };
    }

    const persisted = this.persistAll();
    if (!persisted) {
      this.status.warning = 'The encrypted API key changes could not be saved. The current values apply only to this session.';
    } else {
      delete this.status.warning;
    }
    return { ok: persisted, persisted };
  }

  private loadPersisted(): void {
    if (!this.safeStorage || !fs.existsSync(this.secretsFile)) return;
    try {
      const raw = JSON.parse(fs.readFileSync(this.secretsFile, 'utf-8')) as Record<string, string>;
      for (const name of ['groqApiKey', 'openrouterApiKey'] as SecretKeyName[]) {
        const b64 = raw?.[name];
        if (typeof b64 === 'string' && b64.length > 0) {
          const plain = this.safeStorage.decryptString(Buffer.from(b64, 'base64'));
          const clean = normalizeSecretInput(plain);
          if (clean) this.memoryKeys.set(name, clean);
        }
      }
    } catch (err) {
      console.error('[SecretStore] Failed to load encrypted secrets:', err);
    }
  }

  private persistAll(): boolean {
    if (!this.safeStorage || !this.status.persistent) return false;
    try {
      const dir = path.dirname(this.secretsFile);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

      const payload: Record<string, string> = {};
      for (const [key, value] of this.memoryKeys.entries()) {
        if (value) {
          payload[key] = this.safeStorage.encryptString(value).toString('base64');
        }
      }

      const tmp = `${this.secretsFile}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), { encoding: 'utf-8', mode: 0o600 });
      fs.renameSync(tmp, this.secretsFile);
      return true;
    } catch (err) {
      console.error('[SecretStore] Failed to persist encrypted secrets:', err);
      return false;
    }
  }

  /**
   * Imports any plaintext API keys from a legacy settings.json file and removes
   * those plaintext fields from the legacy file only after encrypted persistence succeeds.
   */
  public migrateFromLegacySettings(legacySettingsPath: string): {
    migrated: SecretKeyName[];
    cleanedLegacyFile: boolean;
  } {
    const migrated: SecretKeyName[] = [];
    if (!fs.existsSync(legacySettingsPath)) {
      return { migrated, cleanedLegacyFile: false };
    }

    try {
      const raw = JSON.parse(fs.readFileSync(legacySettingsPath, 'utf-8')) as Record<string, unknown>;
      if (!raw || typeof raw !== 'object') {
        return { migrated, cleanedLegacyFile: false };
      }

      let foundPlaintext = false;
      for (const name of ['groqApiKey', 'openrouterApiKey'] as SecretKeyName[]) {
        const candidate = normalizeSecretInput(raw[name]);
        if (candidate) {
          foundPlaintext = true;
          if (!this.hasSecret(name)) {
            this.memoryKeys.set(name, candidate);
          }
          migrated.push(name);
        }
      }

      if (!foundPlaintext) {
        return { migrated, cleanedLegacyFile: false };
      }

      if (!this.status.persistent) {
        return { migrated, cleanedLegacyFile: false };
      }

      const saved = this.persistAll();
      if (!saved) {
        return { migrated, cleanedLegacyFile: false };
      }

      delete raw.groqApiKey;
      delete raw.openrouterApiKey;
      const tmp = `${legacySettingsPath}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(raw, null, 2), 'utf-8');
      fs.renameSync(tmp, legacySettingsPath);
      return { migrated, cleanedLegacyFile: true };
    } catch (err) {
      console.error('[SecretStore] Migration failed:', err);
      return { migrated, cleanedLegacyFile: false };
    }
  }
}
