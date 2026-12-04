import { BrowserWindow, shell } from 'electron';
import path from 'path';
import fs from 'fs';

/** Keep privileged renderer navigation on its entry page. */
export function setupWindowSecurity(win: BrowserWindow, rendererUrl: string): void {
  win.webContents.setWindowOpenHandler(({ url }) => {
    try {
      const destination = new URL(url);
      if (['https:', 'http:', 'mailto:'].includes(destination.protocol)) {
        shell.openExternal(destination.href).catch(() => {});
      }
    } catch {
      // Invalid URL.
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, navigationUrl) => {
    if (navigationUrl !== rendererUrl) event.preventDefault();
  });
  win.webContents.on('will-redirect', (event) => event.preventDefault());
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
}

/**
 * Validates a target workspace path before allowing operations.
 * Must be an existing directory on the filesystem.
 */
export function validateWorkspacePath(targetPath: string): { valid: boolean; normalized?: string; error?: string } {
  if (!targetPath || typeof targetPath !== 'string') {
    return { valid: false, error: 'Workspace path must be a non-empty string.' };
  }

  const normalized = path.resolve(targetPath);
  try {
    if (!fs.existsSync(normalized)) {
      return { valid: false, error: `Directory does not exist: ${normalized}` };
    }
    const stat = fs.statSync(normalized);
    if (!stat.isDirectory()) {
      return { valid: false, error: `Path is not a directory: ${normalized}` };
    }
    return { valid: true, normalized };
  } catch (err: any) {
    return { valid: false, error: err.message || 'Failed to access workspace path.' };
  }
}
