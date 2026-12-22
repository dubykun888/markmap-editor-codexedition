import * as React from 'react';
import { dismissRecovery, type RecoveryCopy } from '../storage';
import type { TranslateFn } from '../types';

// The Host reports the basename of a hidden sibling of the saved file.
function RecoveryFile({ t, entry, home }: { t: TranslateFn; entry: RecoveryCopy; home: boolean }) {
  const { source, file } = entry;
  const separator = Math.max(source.lastIndexOf('\\'), source.lastIndexOf('/'));
  const path = source.slice(0, separator + 1) + file;
  const pathElement = React.useRef<HTMLElement>(null);
  const [feedback, setFeedback] = React.useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(path);
      setFeedback(t('recovery.copied'));
    } catch {
      const element = pathElement.current;
      if (!element) return;
      element.focus();
      window.getSelection()?.selectAllChildren(element);
      setFeedback(t('recovery.manualCopy'));
    }
  };
  return (
    <div className="mm-recovery-path">
      {home && <span className="mm-recovery-source">{t('recovery.source')} <bdi>{source}</bdi></span>}
      <code ref={pathElement} tabIndex={0} aria-label={t('recovery.path')} dir="ltr">{path}</code>
      <button type="button" className="mm-btn mm-btn-surface mm-btn-sm" onClick={copy}>
        {t('recovery.copy')}
      </button>
      <button type="button" className="mm-btn mm-btn-ghost mm-btn-sm" onClick={() => dismissRecovery(entry)}>
        {t('action.close')}
      </button>
      <span role="status">{feedback}</span>
    </div>
  );
}

interface RecoveryNoticeProps {
  t: TranslateFn;
  copies: RecoveryCopy[];
  home: boolean;
  error: string | null;
}

export function RecoveryNotice({ t, copies, home, error }: RecoveryNoticeProps) {
  return (
    <section className="mm-conflict-bar mm-recovery">
      <div role="alert">
        <strong>{error && error + ' · '}{t('recovery.title')}</strong>
        <span className="mm-conflict-desc">{home ? t('recovery.homeGuide') : t('recovery.guide')}</span>
      </div>
      {copies.map((entry) => (
        <RecoveryFile key={entry.source + '\0' + entry.file} entry={entry} home={home} t={t} />
      ))}
    </section>
  );
}
