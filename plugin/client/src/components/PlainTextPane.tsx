import * as React from 'react';
import { applyTextareaAction, applyTextareaInput, textareaValue } from '../textarea';
import type { OutlineStats } from '../model';
import type { TranslateFn } from '../types';

interface PlainTextPaneProps {
  t: TranslateFn;
  draft: string;
  stats: OutlineStats;
  onChange: (nextText: string, immediate?: boolean) => void;
}

const ROW_HEIGHT = 22; // Matches .mm-gutter-line and .mm-plain-textarea
const BUFFER_ROWS = 12;

export function PlainTextPane({ t, draft, stats, onChange }: PlainTextPaneProps) {
  const textareaRef = React.useRef<HTMLTextAreaElement | null>(null);
  const gutterRef = React.useRef<HTMLDivElement | null>(null);
  const pendingSelectionRef = React.useRef<{ start: number; end: number } | null>(null);
  const [activeLine, setActiveLine] = React.useState(1);
  const value = React.useMemo(() => textareaValue(draft), [draft]);
  const hintId = React.useId();

  // Keep the scroll range of the full file, with DOM rows only near the viewport.
  const [rows, setRows] = React.useState({ first: 0, count: 100 });
  const syncScroll = React.useCallback(() => {
    const el = textareaRef.current;
    if (!el || !gutterRef.current) return;
    gutterRef.current.scrollTop = el.scrollTop;
    const first = Math.max(0, Math.floor(el.scrollTop / ROW_HEIGHT) - BUFFER_ROWS);
    const count = Math.ceil(el.clientHeight / ROW_HEIGHT) + 2 * BUFFER_ROWS;
    setRows((prev) => prev.first === first && prev.count === count ? prev : { first, count });
  }, []);

  React.useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    const observer = new ResizeObserver(syncScroll);
    observer.observe(el);
    return () => observer.disconnect();
  }, [syncScroll]);

  React.useLayoutEffect(() => {
    const sel = pendingSelectionRef.current;
    const el = textareaRef.current;
    if (sel && el) {
      pendingSelectionRef.current = null;
      el.focus();
      el.setSelectionRange(sel.start, sel.end);
    }
    syncScroll();
  }, [draft, syncScroll]);

  const updateActiveLine = (el: HTMLTextAreaElement) => {
    const pos = el.selectionStart ?? 0;
    const text = el.value;
    let line = 1;
    for (let i = 0; i < pos; i++) {
      if (text.charCodeAt(i) === 10) line++;
    }
    setActiveLine(line);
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
      pendingSelectionRef.current = { start: result.start, end: result.end };
      onChange(result.text, true);
    }
  };

  const first = Math.min(rows.first, Math.max(0, stats.lines - rows.count));
  const lineNumbers = Array.from({ length: Math.min(stats.lines, rows.count) }, (_, i) => first + i + 1);

  return (
    <section className="mm-plain-pane" aria-label={t('mode.text')}>
      <div className="mm-plain-sheet">
        <div className="mm-gutter" ref={gutterRef} aria-hidden="true">
          <div
            className="mm-gutter-inner"
            style={{ height: stats.lines * ROW_HEIGHT, paddingTop: first * ROW_HEIGHT }}
          >
            {lineNumbers.map((num) => (
              <div
                key={num}
                className={`mm-gutter-line${num === activeLine ? ' is-active' : ''}`}
              >
                {num}
              </div>
            ))}
          </div>
        </div>

        <textarea
          ref={textareaRef}
          className="mm-plain-textarea"
          value={value}
          onChange={(e) => {
            updateActiveLine(e.target);
            onChange(applyTextareaInput(draft, value, e.target.value, e.target.selectionStart), false);
          }}
          onScroll={syncScroll}
          onKeyDown={handleKeyDown}
          onClick={(e) => updateActiveLine(e.currentTarget)}
          onKeyUp={(e) => updateActiveLine(e.currentTarget)}
          placeholder={t('plain.placeholder')}
          spellCheck={false}
          aria-label={t('mode.text')}
          aria-describedby={hintId}
        />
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
          {t('plain.escapeHint')} · {t('plain.tabHint')}
        </div>
      </footer>
    </section>
  );
}
