export type EditorMode = 'text' | 'markdown' | 'mindmap';

export type MarkdownLayout = 'edit' | 'split' | 'preview';

export type RootKind = 'workspace' | 'documents' | 'samples' | string;

export interface RootInfo {
  id: string;
  title: string;
  path: string;
  kind: RootKind;
  /** File-viewer sessions can edit the granted document, but not create siblings. */
  canCreate?: boolean;
}

export interface BootstrapResult {
  roots: RootInfo[];
  limits: {
    maxFileBytes: number;
    maxBodyBytes: number;
  };
}

export interface FileEntry {
  path: string;
  name: string;
  relativePath: string;
  size: number;
  mtimeMs: number;
}

export interface ListResult {
  root: string;
  files: FileEntry[];
  truncated: boolean;
}

export interface OpenResult {
  path: string;
  name: string;
  text: string;
  revision: string;
  size: number;
  mtimeMs: number;
}

export interface StatResult {
  path: string;
  exists: boolean;
  revision: string | null;
  size: number | null;
  mtimeMs: number | null;
}

export interface RecentFileItem {
  path: string;
  name: string;
  openedAt: number;
}

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error' | 'external';

export interface ActiveDoc {
  instance: number;
  path: string;
  name: string;
  baseline: string;
  revision: string | null;
  size: number;
  mtimeMs: number;
}

export interface ConflictState {
  instance: number;
  reason: 'save_conflict' | 'external_change' | 'external_deleted';
}

export interface ToastMessage {
  id: number;
  tone: 'info' | 'success' | 'warn' | 'error';
  text: string;
}

export type TranslateFn = (key: string, params?: Record<string, string | number>) => string;
