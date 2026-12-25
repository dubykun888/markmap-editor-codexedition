import type { EditorMode, RecentFileItem } from './types';

const RECENT_KEY = 'codex.markmap.recent.v1';
const MODE_KEY = 'codex.markmap.mode.v1';
const ALIGN_KEY = 'codex.markmap.align.v1';
const RECOVERY_KEY = 'codex.markmap.recoveries.v1';
const MAX_RECENT = 8;

// A server can run on a different OS from its browser. Only Windows
// drive-letter and UNC paths should be compared case-insensitively.
export function pathKey(path: string): string {
  return /^(?:[a-z]:[\\/]|\\\\)/i.test(path) ? path.replaceAll('/', '\\').toLowerCase() : path;
}

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

function safeRemove(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore
  }
}

// Save responses can arrive after the initiating page has unmounted.
// Keep only path metadata, never document text or the conflict snapshot.
export interface RecoveryCopy {
  source: string;
  file: string;
}

function validCopy(value: unknown): value is RecoveryCopy {
  const copy = value as Partial<RecoveryCopy> | null;
  return typeof copy?.source === 'string' && !!copy.source &&
    typeof copy.file === 'string' && !!copy.file && copy.file !== '.' && copy.file !== '..' &&
    !/[\\/\0]/.test(copy.file);
}

function readCopies(): RecoveryCopy[] {
  try {
    const saved: unknown = JSON.parse(safeGet(RECOVERY_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter(validCopy) : [];
  } catch {
    return [];
  }
}

type RecoveryListener = (copies: RecoveryCopy[], added?: RecoveryCopy) => void;
const recoveryListeners = new Set<RecoveryListener>();
let copies = readCopies();

export function getRecoveries() {
  return copies;
}

export function subscribeRecoveries(listener: RecoveryListener) {
  recoveryListeners.add(listener);
  listener(copies);
  return () => { recoveryListeners.delete(listener); };
}

function updateCopies(next: RecoveryCopy[], added?: RecoveryCopy) {
  copies = next;
  if (copies.length) safeSet(RECOVERY_KEY, JSON.stringify(copies));
  else safeRemove(RECOVERY_KEY);
  recoveryListeners.forEach((listener) => listener(copies, added));
}

export function recordRecovery(source: string, file: unknown) {
  const copy = { source, file };
  if (!validCopy(copy) || copies.some((c) => c.source === source && c.file === file)) return;
  updateCopies([copy, ...copies], copy);
}

export function dismissRecovery(copy: RecoveryCopy) {
  updateCopies(copies.filter((entry) => entry !== copy));
}

export function loadRecentFiles(): RecentFileItem[] {
  const raw = safeGet(RECENT_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const items: RecentFileItem[] = [];
    for (const entry of parsed) {
      if (
        entry &&
        typeof entry === 'object' &&
        typeof entry.path === 'string' &&
        entry.path.trim() &&
        typeof entry.name === 'string'
      ) {
        const key = pathKey(entry.path);
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          path: entry.path,
          name: entry.name,
          openedAt: typeof entry.openedAt === 'number' ? entry.openedAt : Date.now(),
        });
        if (items.length >= MAX_RECENT) break;
      }
    }
    return items;
  } catch {
    return [];
  }
}

export function recordRecentFile(item: { path: string; name: string }): RecentFileItem[] {
  const existing = loadRecentFiles();
  const key = pathKey(item.path);
  const next: RecentFileItem[] = [
    { path: item.path, name: item.name, openedAt: Date.now() },
    ...existing.filter((e) => pathKey(e.path) !== key),
  ].slice(0, MAX_RECENT);
  safeSet(RECENT_KEY, JSON.stringify(next));
  return next;
}

export function removeRecentFile(path: string): RecentFileItem[] {
  const key = pathKey(path);
  const next = loadRecentFiles().filter((e) => pathKey(e.path) !== key);
  safeSet(RECENT_KEY, JSON.stringify(next));
  return next;
}

export function loadLastMode(): EditorMode {
  const raw = safeGet(MODE_KEY);
  if (raw === 'text' || raw === 'markdown' || raw === 'mindmap') {
    return raw;
  }
  return 'mindmap';
}

export function saveLastMode(mode: EditorMode): void {
  safeSet(MODE_KEY, mode);
}

export function loadAutoAlign(): boolean {
  return safeGet(ALIGN_KEY) === 'true';
}

export function saveAutoAlign(enabled: boolean): void {
  safeSet(ALIGN_KEY, String(enabled));
}
