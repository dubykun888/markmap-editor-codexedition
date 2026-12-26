import * as React from 'react';
import { RpcError } from '../api';
import { isApp } from '../bridge';
import { exportMap, type ExportFormat, type ExportTheme } from '../exportMap';
import type { TranslateFn } from '../types';
import { ModalFrame } from './Dialogs';

export function ExportDialog({ t, svg, path, lastFormat, onExported, onClose, onDownload }: {
  t: TranslateFn;
  svg: SVGSVGElement;
  path: string;
  lastFormat: ExportFormat;
  onExported: (format: ExportFormat) => void;
  onClose: () => void;
  onDownload: (message: string) => void;
}) {
  const [format, setFormat] = React.useState(lastFormat);
  const [theme, setTheme] = React.useState<ExportTheme>('auto');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [saved, setSaved] = React.useState('');
  const [warning, setWarning] = React.useState('');
  const [copied, setCopied] = React.useState(false);
  const location = React.useRef<HTMLTextAreaElement>(null);

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await exportMap(svg, path, format, theme);
      onExported(format);
      const note = [
        result.omitted && t('export.omitted', { count: result.omitted }),
        result.missing && t('export.missing', { count: result.missing }),
      ].filter(Boolean).join(' ');
      if (result.path) {
        setSaved(result.path);
        setWarning(note);
      } else {
        onDownload([t('export.download'), note].filter(Boolean).join(' '));
      }
    } catch (err) {
      setError(err instanceof RangeError || (err instanceof RpcError && err.code === 'TOO_LARGE')
        ? t('export.large') : err instanceof RpcError ? t('export.writeFailed') : t('export.failed'));
    } finally {
      setBusy(false);
    }
  }

  async function copyPath() {
    try {
      await navigator.clipboard.writeText(saved);
      setCopied(true);
    } catch {
      location.current?.select();
      setWarning(t('recovery.manualCopy'));
    }
  }

  return (
    <ModalFrame width="sm" titleId="mm-export-title" closeLabel={t('action.close')}
      title={t(saved ? 'export.saved' : 'export.title')} subtitle={saved ? undefined : t('export.scope')}
      onClose={() => { if (!busy) onClose(); }}>
      {saved ? (
        <>
          <textarea ref={location} className="mm-input" rows={3} readOnly aria-label={t('export.path')}
            value={saved} onFocus={event => event.currentTarget.select()} />
          {warning && <p className="mm-dialog-copy" role="status">{warning}</p>}
          <div className="mm-dialog-footer">
            <button type="button" className="mm-btn mm-btn-surface" onClick={copyPath}>
              {t(copied ? 'recovery.copied' : 'export.copy')}
            </button>
            <button type="button" className="mm-btn mm-btn-primary" onClick={onClose}>{t('action.close')}</button>
          </div>
        </>
      ) : (
        <div className="mm-form" aria-busy={busy}>
          <label className="mm-form-group">
            <span className="mm-field-label">{t('export.format')}</span>
            <select id="mm-export-format" className="mm-input" value={format} disabled={busy}
              onChange={event => setFormat(event.target.value as ExportFormat)}>
              <option value="png">{t('export.png')}</option>
              <option value="pdf">{t('export.pdf')}</option>
            </select>
          </label>
          {format === 'pdf' && <p className="mm-dialog-subtitle">{t('export.pdfHint')}</p>}
          <label className="mm-form-group">
            <span className="mm-field-label">{t('export.theme')}</span>
            <select id="mm-export-theme" className="mm-input" value={theme} disabled={busy}
              onChange={event => setTheme(event.target.value as ExportTheme)}>
              <option value="auto">{t(isApp ? 'export.auto' : 'export.system')}</option>
              <option value="light">{t('export.light')}</option>
              <option value="dark">{t('export.dark')}</option>
            </select>
          </label>
          {isApp && <p className="mm-dialog-subtitle">{t('export.destination')}</p>}
          {error && <div role="alert" style={{ color: 'var(--mm-err)' }}>{error}</div>}
          <div className="mm-dialog-footer">
            <button type="button" className="mm-btn mm-btn-ghost" onClick={onClose} disabled={busy}>
              {t('action.cancel')}
            </button>
            <button type="button" className="mm-btn mm-btn-primary" onClick={submit} disabled={busy} aria-label={t('export.confirm')}>
              {t(busy ? 'export.busy' : 'export.confirm')}
            </button>
          </div>
        </div>
      )}
    </ModalFrame>
  );
}
