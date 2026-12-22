import type { TranslateFn } from './types';

/** The portion of an outline node needed to quote its Markdown subtree. */
export interface ChatQuoteNode {
  line: number;
  endLine: number;
  label: string;
  rawLabel: string;
}

/** Keep a one-click quote useful without letting a whole large map flood the composer. */
export const MAX_CHAT_QUOTE_CHARS = 12_000;

function leafName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function clipCharacters(value: string, limit: number): { text: string; clipped: boolean } {
  if (value.length <= limit) return { text: value, clipped: false };
  const clipped = value.slice(0, limit);
  // Do not leave half of a UTF-16 surrogate pair at the cut.
  const safe = /[\uD800-\uDBFF]$/.test(clipped) ? clipped.slice(0, -1) : clipped;
  return { text: safe, clipped: true };
}

/**
 * Build the plain-text quote the user can paste into a Codex conversation.
 *
 * We quote the source slice for the selected topic and its descendants, plus
 * enough provenance for the agent to locate the rest of the file. This never
 * edits the Markdown draft.
 */
export function buildNodeChatQuote(
  draft: string,
  node: ChatQuoteNode,
  documentPath: string,
  t: TranslateFn
): string {
  const lines = draft.replace(/^\uFEFF/, '').split(/\r\n?|\n/);
  const start = Math.max(0, Math.min(node.line, lines.length - 1));
  const end = Math.max(start, Math.min(node.endLine, lines.length - 1));
  let excerpt = lines.slice(start, end + 1).join('\n').replace(/\s+$/u, '');
  if (!excerpt.trim()) excerpt = node.rawLabel;

  const limited = clipCharacters(excerpt, MAX_CHAT_QUOTE_CHARS);
  const header = t('chat.quoteHeader', {
    label: node.label || leafName(documentPath),
    name: leafName(documentPath),
    start: node.line + 1,
    end: node.endLine + 1,
  });
  const source = t('chat.quoteSource', { path: documentPath });
  const footer = limited.clipped ? `\n\n${t('chat.quoteTruncated')}` : '';
  return `${header}\n${source}\n\n${limited.text}${footer}`;
}
