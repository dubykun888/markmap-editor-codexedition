import MarkdownIt from 'markdown-it';
import { isApp } from './bridge';

/**
 * Resolve local image destinations against the source document and read
 * them via the same session-scoped route for Markdown and Markmap.
 */

const imageMarkdown = new MarkdownIt({ html: false, linkify: false, breaks: false });
const ATX_HEADING = /^ {0,3}#{1,6}(?:[ \t]+|$)/u;
const LIST_ITEM = /^\s*(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|$)/u;

/**
 * Markmap's Markdown parser turns an image-only paragraph into a synthetic
 * `img` branch. That branch is fragile: adding a child heading beneath it can
 * make markmap-lib drop it, and it is not an editable Core topic.
 *
 * For rendering only (never for the saved draft), fold an image-only
 * paragraph into the heading/list line above it. The node then owns an inline
 * `<img>` just like `## 标题 ![说明](path)`, line numbers remain unchanged,
 * and the image survives later edits to that topic.
 */
export function inlineStandaloneImages(markdown: string): string {
  if (!markdown.includes('![')) return markdown;
  const tokens = imageMarkdown.parse(markdown, {});
  const lines = markdown.split(/\r\n?|\n/u);
  let changed = false;

  for (let index = 0; index < tokens.length; index++) {
    const open = tokens[index];
    if (open.type !== 'paragraph_open' || !open.map) continue;
    const inline = tokens[index + 1];
    if (inline?.type !== 'inline' || !inline.children) continue;
    const meaningful = inline.children.filter(token =>
      token.type !== 'softbreak' && token.type !== 'hardbreak' &&
      !(token.type === 'text' && token.content.trim() === ''));
    if (meaningful.length === 0 || meaningful.some(token => token.type !== 'image')) continue;

    const [start, end] = open.map;
    let previous = start - 1;
    while (previous >= 0 && lines[previous]?.trim() === '') previous--;
    if (previous < 0) continue;
    const host = lines[previous] ?? '';
    if (!ATX_HEADING.test(host) && !LIST_ITEM.test(host)) continue;

    const imageText = lines.slice(start, end).map(line => line.trim()).join(' ');
    if (!imageText) continue;
    lines[previous] = `${host.replace(/[ \t]+$/u, '')} ${imageText}`;
    for (let line = start; line < end; line++) lines[line] = '';
    changed = true;
  }

  return changed ? lines.join('\n') : markdown;
}

function isAbsoluteWorkspacePath(path: string): boolean {
  return path.startsWith('/') || /^[A-Za-z]:[/\\]/.test(path);
}

function directoryOf(filePath: string): string {
  const cut = Math.max(filePath.lastIndexOf('/'), filePath.lastIndexOf('\\'));
  return cut < 0 ? '' : filePath.slice(0, cut + 1);
}

/** URL of the session file route for an already-decoded absolute path. */
export function fileMediaUrl(base: string, path: string): string | undefined {
  if (!isAbsoluteWorkspacePath(path) || /^[/\\]{2}/u.test(path) ||
      /[\u0000-\u001f\u007f]/u.test(path)) {
    return undefined;
  }
  try {
    const route = `api/file?path=${encodeURIComponent(path)}`;
    if (isApp) return `markmap-local:/${route}`;
    if (!/^https?:\/\//u.test(base)) return undefined;
    return new URL(route, base).href;
  } catch {
    return undefined;
  }
}

/**
 * Resolve one authored Markdown image destination.
 *
 * - HTTP(S) URLs stay absolute authored URLs.
 * - Local absolute paths and paths relative to `documentPath` go through the
 *   authenticated file route.
 * - `data:`, `file:`, `javascript:` and malformed/relative-without-document
 *   destinations are rejected.
 *
 * URL escapes are decoded once. Query and fragment suffixes are ignored for
 * local paths.
 */
export function resolveMarkdownImageUrl(
  base: string,
  documentPath: string | null | undefined,
  destination: string
): string | undefined {
  const value = destination.trim();
  if (!value) return undefined;

  if (/^https?:\/\//iu.test(value)) {
    try {
      const remote = new URL(value);
      if (remote.protocol === 'http:' || remote.protocol === 'https:') return value;
    } catch {
      // Fall through to the local-path handling (which will reject a scheme).
    }
    return undefined;
  }

  const suffix = value.search(/[?#]/u);
  let path: string;
  try {
    path = decodeURIComponent(suffix === -1 ? value : value.slice(0, suffix));
  } catch {
    return undefined;
  }
  if (!path) return undefined;

  const windowsDrive = /^[a-z]:[/\\]/iu.test(path);
  if (!windowsDrive && /^[a-z][a-z\d+.-]*:/iu.test(path)) return undefined;
  if (!isAbsoluteWorkspacePath(path)) {
    if (!documentPath) return undefined;
    path = directoryOf(documentPath) + path;
  }
  return fileMediaUrl(base, path);
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: '\u00a0',
};

function decodeHtmlEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/giu, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1]?.toLowerCase() === 'x'
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

function escapeHtmlAttribute(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

const IMG_TAG = /<img\b(?:[^"'>]|"[^"]*"|'[^']*')*>/giu;
// Consume complete quoted values, so an alt string containing " src='…'"
// or a data-src attribute cannot take precedence over the actual image URL.
const ATTRIBUTE = /(?:\s(src)\s*=\s*)?(?:"([^"]*)"|'([^']*)')/giu;

/**
 * Rewrite only the `src` attributes of `<img>` elements in already-sanitized
 * HTML. Unsupported/missing destinations lose their `src` (so the browser
 * shows alt text rather than requesting a wrong relative URL).
 */
export function rewriteHtmlImageSources(
  html: string,
  resolve: (destination: string) => string | undefined
): string {
  return html.replace(IMG_TAG, (tag) =>
    tag.replace(ATTRIBUTE, (value, src, doubleQuoted, singleQuoted) => {
      if (!src) return value;
      const url = resolve(decodeHtmlEntities(doubleQuoted ?? singleQuoted));
      return url === undefined ? ' ' : ` src="${escapeHtmlAttribute(url)}"`;
    }));
}
