import * as React from 'react';
import MarkdownIt from 'markdown-it';
import DOMPurify from 'dompurify';
import { resolveMarkdownImageUrl, rewriteHtmlImageSources } from '../images';
import { applyTextareaAction, applyTextareaInput, textareaValue, type FormatAction } from '../textarea';
import type { OutlineStats } from '../model';
import type { MarkdownLayout, TranslateFn } from '../types';

interface MarkdownPaneProps {
  t: TranslateFn;
  draft: string;
  /** Host absolute path of the open document; local images resolve beside it. */
  documentPath: string | null;
  stats: OutlineStats;
  onChange: (nextText: string, immediate?: boolean) => void;
}

function createMarkdownRenderer(): MarkdownIt {
  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: true,
    typographer: false,
  });

  const defaultLinkOpen =
    md.renderer.rules.link_open ||
    ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

  md.renderer.rules.link_open = (tokens, idx, options, env, self) => {
    const token = tokens[idx];
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener noreferrer');
    return defaultLinkOpen(tokens, idx, options, env, self);
  };

  return md;
}

function decorateTaskItems(html: string): string {
  return html
    .replace(
      /<li>(\s*(?:<p>)?)\[ \]\s+/g,
      '<li class="mm-md-task">$1<span class="mm-md-check" aria-hidden="true"></span>'
    )
    .replace(
      /<li>(\s*(?:<p>)?)\[[xX]\]\s+/g,
      '<li class="mm-md-task is-done">$1<span class="mm-md-check is-done" aria-hidden="true"></span>'
    );
}

export function MarkdownPane({ t, draft, documentPath, stats, onChange }: MarkdownPaneProps) {
  const [layout, setLayout] = React.useState<MarkdownLayout>('split');
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const pendingSelRef = React.useRef<{ start: number; end: number } | null>(null);
  const value = React.useMemo(() => textareaValue(draft), [draft]);
  const hintId = React.useId();

  const md = React.useMemo(() => createMarkdownRenderer(), []);

  const previewHtml = React.useMemo(() => {
    if (!draft.trim()) return '';
    const raw = md.render(draft);
    const withTasks = decorateTaskItems(raw);
    const sanitized = DOMPurify.sanitize(withTasks, {
      FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
      FORBID_ATTR: ['style', 'srcset', 'referrerpolicy'],
      ADD_ATTR: ['target', 'rel'],
    });
    // Rewrite only sanitized markup and escape replacements as HTML attributes.
    return rewriteHtmlImageSources(sanitized, destination =>
      resolveMarkdownImageUrl(document.baseURI, documentPath, destination));
  }, [documentPath, draft, md]);

  React.useLayoutEffect(() => {
    const sel = pendingSelRef.current;
    const el = textareaRef.current;
    if (sel && el) {
      pendingSelRef.current = null;
      el.focus();
      el.setSelectionRange(sel.start, sel.end);
    }
  }, [draft]);

  const runAction = (action: FormatAction) => {
    const el = textareaRef.current;
    if (!el) return;
    const result = applyTextareaAction(draft, el.selectionStart, el.selectionEnd, action);
    pendingSelRef.current = { start: result.start, end: result.end };
    onChange(result.text, true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const el = e.currentTarget;
    if (e.key === 'Escape') {
      el.blur();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const result = applyTextareaAction(
        draft, el.selectionStart, el.selectionEnd, e.shiftKey ? 'outdent' : 'indent'
      );
      if (result.text === draft) return;
      pendingSelRef.current = { start: result.start, end: result.end };
      onChange(result.text, true);
    }
  };

  const toolbarItems: { id: FormatAction; glyph: string; label: string }[] = [
    { id: 'h1', glyph: 'H1', label: t('md.tool.h1') },
    { id: 'h2', glyph: 'H2', label: t('md.tool.h2') },
    { id: 'h3', glyph: 'H3', label: t('md.tool.h3') },
    { id: 'bold', glyph: 'B', label: t('md.tool.bold') },
    { id: 'italic', glyph: 'I', label: t('md.tool.italic') },
    { id: 'code', glyph: '</>', label: t('md.tool.code') },
    { id: 'ul', glyph: '•', label: t('md.tool.ul') },
    { id: 'ol', glyph: '1.', label: t('md.tool.ol') },
    { id: 'task', glyph: '☐', label: t('md.tool.task') },
    { id: 'link', glyph: '↗', label: t('md.tool.link') },
    { id: 'quote', glyph: '“', label: t('md.tool.quote') },
    { id: 'fence', glyph: '{ }', label: t('md.tool.fence') },
  ];

  return (
    <section className={`mm-md-pane is-layout-${layout}`} aria-label={t('mode.markdown')}>
      <div className="mm-md-toolbar">
        <div className="mm-md-tools" role="toolbar" aria-label={t('mode.markdown')}>
          {toolbarItems.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`mm-tool-btn${item.id === 'bold' ? ' is-bold' : ''}${item.id === 'italic' ? ' is-italic' : ''}`}
              onClick={() => runAction(item.id)}
              disabled={layout === 'preview'}
              title={item.label}
              aria-label={item.label}
            >
              {item.glyph}
            </button>
          ))}
        </div>

        <div className="mm-layout-toggle" role="group" aria-label="Markdown layout">
          <button
            type="button"
            className={`mm-seg-btn${layout === 'edit' ? ' is-active' : ''}`}
            onClick={() => setLayout('edit')}
          >
            {t('md.layoutEdit')}
          </button>
          <button
            type="button"
            className={`mm-seg-btn${layout === 'split' ? ' is-active' : ''}`}
            onClick={() => setLayout('split')}
          >
            {t('md.layoutSplit')}
          </button>
          <button
            type="button"
            className={`mm-seg-btn${layout === 'preview' ? ' is-active' : ''}`}
            onClick={() => setLayout('preview')}
          >
            {t('md.layoutPreview')}
          </button>
        </div>
      </div>

      <div className="mm-md-body">
        {layout !== 'preview' && (
          <div className="mm-md-editor-col">
            <textarea
              ref={textareaRef}
              className="mm-md-textarea"
              value={value}
              onChange={(e) => onChange(applyTextareaInput(draft, value, e.target.value, e.target.selectionStart), false)}
              onKeyDown={handleKeyDown}
              placeholder={t('plain.placeholder')}
              spellCheck={false}
              aria-label={t('md.layoutEdit')}
              aria-describedby={hintId}
            />
          </div>
        )}

        {layout !== 'edit' && (
          <div className="mm-md-preview-col" aria-label={t('md.layoutPreview')}>
            {previewHtml ? (
              <article
                className="mm-prose"
                dangerouslySetInnerHTML={{ __html: previewHtml }}
              />
            ) : (
              <div className="mm-prose-empty">{t('md.previewEmpty')}</div>
            )}
          </div>
        )}
      </div>

      <footer className="mm-pane-footer">
        <div className="mm-footer-metrics">
          <span>{t('plain.lines', { count: stats.lines })}</span>
          <span className="mm-sep">·</span>
          <span>{t('plain.words', { count: stats.words })}</span>
          <span className="mm-sep">·</span>
          <span>{t('plain.chars', { count: stats.chars })}</span>
          <span className="mm-sep">·</span>
          <span>{t('plain.reading', { min: Math.max(1, stats.readingMinutes || 1) })}</span>
        </div>
        <div className="mm-footer-hint" id={hintId}>
          {layout !== 'preview' && <>{t('plain.escapeHint')} · </>}
          {stats.tasks > 0 ? `${stats.done}/${stats.tasks} tasks` : t('mode.markdown')}
        </div>
      </footer>
    </section>
  );
}
