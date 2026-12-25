import * as React from 'react';
import { api, RpcError } from '../api';
import { IconClose, IconFolderOpen, IconSearch } from '../icons';
import { buildTemplateContent, ensureMarkdownExtension, type TemplateId } from '../templates';
import type { FileEntry, OpenResult, RootInfo, TranslateFn } from '../types';

interface ModalFrameProps {
  titleId: string;
  title: string;
  subtitle?: string;
  onClose: () => void;
  closeLabel: string;
  width?: 'sm' | 'md' | 'lg';
  children: React.ReactNode;
}

export function ModalFrame({
  titleId,
  title,
  subtitle,
  onClose,
  closeLabel,
  width = 'md',
  children,
}: ModalFrameProps) {
  const dialogRef = React.useRef<HTMLDivElement | null>(null);

  React.useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const prevFocused = document.activeElement as HTMLElement | null;
    const focusTarget = dialog.querySelector<HTMLElement>(
      'input:enabled, select:enabled, textarea:enabled, button:enabled:not([data-close-btn])'
    );
    (focusTarget ?? dialog).focus();

    // Isolate the editor, including any alert inserted during a pending save.
    // Leave the host shell and live announcements alone.
    const studio = dialog.closest('.mm-studio');
    const isolated = new Set<HTMLElement>();
    const isolate = () => {
      studio?.querySelectorAll<HTMLElement>(
        ':scope > :not(style, .mm-backdrop, .mm-toast-stack, [inert])'
      ).forEach((element) => {
        element.inert = true;
        isolated.add(element);
      });
    };
    isolate();
    const observer = new MutationObserver(isolate);
    if (studio) observer.observe(studio, { childList: true });
    return () => {
      observer.disconnect();
      isolated.forEach((element) => { element.inert = false; });
      prevFocused?.focus?.();
    };
  }, []);

  React.useLayoutEffect(() => {
    const dialog = dialogRef.current!;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229) return;
      const active = document.activeElement;
      // Disabling the focused submit button can move focus to the body.
      if (active !== document.body && !dialog.contains(active)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== 'Tab') return;
      const controls = dialog.querySelectorAll<HTMLElement>(
        'button:enabled, input:enabled, select:enabled, textarea:enabled'
      );
      const first = controls[0];
      const last = controls[controls.length - 1];
      if (!Array.from(controls).some((control) => control === active) ||
          active === (e.shiftKey ? first : last)) {
        e.preventDefault();
        ((e.shiftKey ? last : first) ?? dialog).focus();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="mm-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          e.preventDefault();
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        className={`mm-dialog is-${width}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="mm-dialog-head">
          <div>
            <h2 id={titleId} className="mm-dialog-title">
              {title}
            </h2>
            {subtitle && <p className="mm-dialog-subtitle">{subtitle}</p>}
          </div>
          <button
            type="button"
            data-close-btn="true"
            className="mm-icon-btn"
            onClick={onClose}
            aria-label={closeLabel}
            title={closeLabel}
          >
            <IconClose size={16} />
          </button>
        </div>
        <div className="mm-dialog-body">{children}</div>
      </div>
    </div>
  );
}

export function QuoteDialog({ t, text, onClose }: {
  t: TranslateFn;
  text: string;
  onClose: () => void;
}) {
  return (
    <ModalFrame titleId="mm-quote-title" title={t('chat.copyButton')}
      subtitle={t('chat.quoteManual')} closeLabel={t('action.close')} onClose={onClose}>
      <textarea className="mm-quote-text" aria-label={t('chat.copyButton')}
        value={text} readOnly onFocus={(event) => event.currentTarget.select()} />
    </ModalFrame>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatErrorText(t: TranslateFn, err: unknown): string {
  if (err instanceof RpcError) {
    const key = `err.${err.code}`;
    const mapped = t(key);
    return mapped !== key ? mapped : err.message;
  }
  return err instanceof Error ? err.message : t('err.IO_ERROR');
}

interface OpenFileModalProps {
  t: TranslateFn;
  roots: RootInfo[];
  initialRoot?: string;
  onClose: () => void;
  onSelectPath: (path: string) => void;
}

export function OpenFileModal({
  t,
  roots,
  initialRoot,
  onClose,
  onSelectPath,
}: OpenFileModalProps) {
  const [selectedRoot, setSelectedRoot] = React.useState<string>(() => {
    if (initialRoot && roots.some((r) => r.path === initialRoot)) return initialRoot;
    return roots[0]?.path ?? '';
  });
  const [search, setSearch] = React.useState('');
  const [manualPath, setManualPath] = React.useState('');
  const [files, setFiles] = React.useState<FileEntry[]>([]);
  const [truncated, setTruncated] = React.useState(false);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  React.useLayoutEffect(() => {
    if (!selectedRoot) {
      setFiles([]);
      setTruncated(false);
      setLoading(false);
      setError(null);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setTruncated(false);
    api
      .list(selectedRoot, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setFiles(res.files);
        setTruncated(res.truncated);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setError(formatErrorText(t, err));
        setFiles([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [selectedRoot, t]);

  const filtered = React.useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return files;
    return files.filter(
      (f) => f.name.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q)
    );
  }, [files, search]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = manualPath.trim();
    if (!cleaned) return;
    onSelectPath(cleaned);
  };

  const fileOnly = roots.some((r) => r.path === selectedRoot && r.canCreate === false);

  return (
    <ModalFrame
      titleId="mm-open-modal-title"
      title={t('openModal.title')}
      subtitle={t(fileOnly ? 'openModal.fileOnly' : 'openModal.subtitle')}
      onClose={onClose}
      closeLabel={t('action.close')}
      width="lg"
    >
      <div className="mm-root-tabs" role="tablist">
        {roots.map((root) => (
          <button
            key={root.id}
            type="button"
            role="tab"
            aria-selected={selectedRoot === root.path}
            className={`mm-root-tab${selectedRoot === root.path ? ' is-active' : ''}`}
            onClick={() => setSelectedRoot(root.path)}
            title={root.path}
          >
            {root.title}
          </button>
        ))}
      </div>

      <div className="mm-search-bar">
        <IconSearch size={16} className="mm-search-icon" />
        <input
          type="text"
          className="mm-input mm-search-input"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('openModal.searchPlaceholder')}
          aria-label={t('openModal.searchPlaceholder')}
        />
        {!loading && !error && (
          <span className="mm-search-count">
            {t('openModal.fileCount', { count: filtered.length })}
          </span>
        )}
      </div>

      {truncated && (
        <div className="mm-notice-bar">
          {t('openModal.truncated', { count: files.length })}
        </div>
      )}

      <div className="mm-file-list-wrap">
        {loading ? (
          <div className="mm-skeleton-stack" aria-busy="true" aria-label={t('openModal.loading')}>
            <div className="mm-skeleton-line" />
            <div className="mm-skeleton-line is-short" />
            <div className="mm-skeleton-line" />
            <div className="mm-skeleton-line is-short" />
          </div>
        ) : error ? (
          <div className="mm-inline-alert" role="alert">
            <span>{error}</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="mm-empty-sheet">
            <IconFolderOpen size={20} className="mm-empty-icon" />
            <p>{t('openModal.empty')}</p>
          </div>
        ) : (
          <div className="mm-file-list">
            {filtered.map((file) => (
              <button
                key={file.path}
                type="button"
                className="mm-file-row"
                onClick={() => onSelectPath(file.path)}
              >
                <div className="mm-file-row-main">
                  <span className="mm-file-name">{file.name}</span>
                  <span className="mm-file-rel">{file.relativePath}</span>
                </div>
                <div className="mm-file-meta">
                  <span>{formatBytes(file.size)}</span>
                  <span>{new Date(file.mtimeMs).toLocaleDateString()}</span>
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      <form className="mm-manual-form" onSubmit={handleManualSubmit} hidden={fileOnly}>
        <label className="mm-field-label" htmlFor="mm-manual-path">
          {t('openModal.manualLabel')}
        </label>
        <div className="mm-manual-row">
          <input
            id="mm-manual-path"
            type="text"
            disabled={fileOnly}
            className="mm-input"
            value={manualPath}
            onChange={(e) => setManualPath(e.target.value)}
            placeholder={t('openModal.manualPlaceholder')}
          />
          <button
            type="submit"
            className="mm-btn mm-btn-surface"
            disabled={fileOnly || !manualPath.trim()}
          >
            {t('openModal.manualOpen')}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

interface NewFileModalProps {
  t: TranslateFn;
  roots: RootInfo[];
  initialRoot?: string;
  onClose: () => void;
  onCreated: (doc: OpenResult) => void;
}

export function NewFileModal({
  t,
  roots,
  initialRoot,
  onClose,
  onCreated,
}: NewFileModalProps) {
  const defaultRoot = React.useMemo(() => {
    if (initialRoot && roots.some((r) => r.path === initialRoot)) return initialRoot;
    const preferred = roots.find((r) => r.kind === 'workspace') ?? roots.find((r) => r.kind === 'documents') ?? roots[0];
    return preferred?.path ?? '';
  }, [initialRoot, roots]);

  const [root, setRoot] = React.useState(defaultRoot);
  const [relativePath, setRelativePath] = React.useState('');
  const [template, setTemplate] = React.useState<TemplateId>('starter');
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const createRequest = React.useRef<AbortController | null>(null);

  React.useLayoutEffect(() => () => createRequest.current?.abort(), []);

  const handleClose = () => {
    // Invalidate the client response even if the host has already created the file.
    createRequest.current?.abort();
    onClose();
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (createRequest.current) return;
    setError(null);
    const finalRel = ensureMarkdownExtension(relativePath);
    if (!finalRel) {
      setError(t('newModal.pathRequired'));
      return;
    }
    if (!root) {
      setError(t('welcome.rootsEmpty'));
      return;
    }

    const controller = new AbortController();
    createRequest.current = controller;
    setSubmitting(true);
    try {
      const text = buildTemplateContent(template, finalRel, document.documentElement.lang);
      const created = await api.create({ root, relativePath: finalRel, text }, controller.signal);
      if (!controller.signal.aborted) onCreated(created);
    } catch (err) {
      if (controller.signal.aborted) return;
      createRequest.current = null;
      setError(formatErrorText(t, err));
      setSubmitting(false);
    }
  };

  const templates: { id: TemplateId; title: string; desc: string }[] = [
    { id: 'blank', title: t('newModal.tpl.blank'), desc: t('newModal.tpl.blankDesc') },
    { id: 'starter', title: t('newModal.tpl.starter'), desc: t('newModal.tpl.starterDesc') },
    { id: 'meeting', title: t('newModal.tpl.meeting'), desc: t('newModal.tpl.meetingDesc') },
  ];

  return (
    <ModalFrame
      titleId="mm-new-modal-title"
      title={t('newModal.title')}
      subtitle={t('newModal.subtitle')}
      onClose={handleClose}
      closeLabel={t('action.close')}
      width="md"
    >
      <form className="mm-form" onSubmit={handleSubmit}>
        <div className="mm-form-group">
          <label className="mm-field-label" htmlFor="mm-new-root">
            {t('newModal.rootLabel')}
          </label>
          <select
            id="mm-new-root"
            className="mm-input"
            disabled={submitting}
            value={root}
            onChange={(e) => setRoot(e.target.value)}
          >
            {roots.map((r) => (
              <option key={r.id} value={r.path}>
                {r.title} — {r.path}
              </option>
            ))}
          </select>
        </div>

        {roots.some((r) => r.path === root && r.kind === 'samples') && (
          <div className="mm-notice-bar" role="status">{t('newModal.samples', { path: root })}</div>
        )}

        <div className="mm-form-group">
          <label className="mm-field-label" htmlFor="mm-new-path">
            {t('newModal.pathLabel')}
          </label>
          <input
            id="mm-new-path"
            type="text"
            className="mm-input"
            disabled={submitting}
            value={relativePath}
            onChange={(e) => setRelativePath(e.target.value)}
            placeholder={t('newModal.pathPlaceholder')}
          />
        </div>

        <div className="mm-form-group">
          <span className="mm-field-label">{t('newModal.templateLabel')}</span>
          <div className="mm-template-grid" role="radiogroup" aria-label={t('newModal.templateLabel')}>
            {templates.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                role="radio"
                disabled={submitting}
                aria-checked={template === tpl.id}
                className={`mm-template-card${template === tpl.id ? ' is-selected' : ''}`}
                onClick={() => setTemplate(tpl.id)}
              >
                <span className="mm-template-name">{tpl.title}</span>
                <span className="mm-template-desc">{tpl.desc}</span>
              </button>
            ))}
          </div>
        </div>

        {error && (
          <div className="mm-inline-alert" role="alert">
            <span>{error}</span>
          </div>
        )}

        <div className="mm-dialog-footer">
          <button type="button" className="mm-btn mm-btn-ghost" onClick={handleClose}>
            {t('action.cancel')}
          </button>
          <button
            type="submit"
            className="mm-btn mm-btn-primary"
            disabled={submitting || !root}
          >
            {submitting ? t('newModal.creating') : t('newModal.submit')}
          </button>
        </div>
      </form>
    </ModalFrame>
  );
}

interface UnsavedDialogProps {
  t: TranslateFn;
  docName: string;
  saving: boolean;
  onSaveAndContinue: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}

export function UnsavedDialog({
  t,
  docName,
  saving,
  onSaveAndContinue,
  onDiscard,
  onCancel,
}: UnsavedDialogProps) {
  return (
    <ModalFrame
      titleId="mm-unsaved-title"
      title={t('unsaved.title')}
      onClose={onCancel}
      closeLabel={t('action.close')}
      width="sm"
    >
      <p className="mm-dialog-copy">{t('unsaved.desc', { name: docName })}</p>
      <div className="mm-dialog-footer">
        <button type="button" className="mm-btn mm-btn-ghost" onClick={onCancel}>
          {t('action.cancel')}
        </button>
        <button type="button" className="mm-btn mm-btn-danger-ghost" disabled={saving} onClick={onDiscard}>
          {t('unsaved.discard')}
        </button>
        <button
          type="button"
          className="mm-btn mm-btn-primary"
          disabled={saving}
          onClick={onSaveAndContinue}
        >
          {saving ? t('action.saving') : t('unsaved.saveAndContinue')}
        </button>
      </div>
    </ModalFrame>
  );
}

interface DeleteNodeDialogProps {
  t: TranslateFn;
  label: string;
  childCount: number;
  onConfirm: () => void;
  onCancel: () => void;
}

export function DeleteNodeDialog({
  t,
  label,
  childCount,
  onConfirm,
  onCancel,
}: DeleteNodeDialogProps) {
  return (
    <ModalFrame
      titleId="mm-delete-node-title"
      title={t('deleteNode.title')}
      onClose={onCancel}
      closeLabel={t('action.close')}
      width="sm"
    >
      <p className="mm-dialog-copy">
        {t('deleteNode.desc', { label: label || '—', count: childCount })}
      </p>
      <div className="mm-dialog-footer">
        <button type="button" className="mm-btn mm-btn-ghost" onClick={onCancel}>
          {t('action.cancel')}
        </button>
        <button type="button" className="mm-btn mm-btn-danger" onClick={onConfirm}>
          {t('deleteNode.confirm')}
        </button>
      </div>
    </ModalFrame>
  );
}
