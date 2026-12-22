import type { EditorMode } from './types';

export function defaultLanguage(browserLanguage: string): 'zh' | 'en' {
  return /^en\b/i.test(browserLanguage) ? 'en' : 'zh';
}

export function readLaunchUrl(url: URL): { file?: string; mode?: EditorMode; lang?: 'zh' | 'en' } {
  const lang = url.searchParams.get('lang');
  const mode = url.searchParams.get('mode');
  return {
    file: url.searchParams.get('file') || undefined,
    mode: mode === 'text' || mode === 'markdown' || mode === 'mindmap' ? mode : undefined,
    lang: lang === 'en' || lang === 'zh' ? lang : undefined,
  };
}

// A reload restores this tab's file. Replace the URL only once a navigation
// succeeds, never adding a history entry that could bypass the unsaved guard.
export function syncEditorUrl(file: string | null, mode: EditorMode) {
  const url = new URL(window.location.href);
  if (file) url.searchParams.set('file', file);
  else url.searchParams.delete('file');
  url.searchParams.set('mode', mode);
  if (url.href !== window.location.href) {
    window.history.replaceState(window.history.state, '', url);
  }
}
