import * as React from 'react';
import {
  IconCompass,
  IconFilePlus,
  IconFolderOpen,
  IconMarkdown,
  IconMindmap,
  IconPlainText,
  IconRedo,
  IconSave,
  IconUndo,
} from '../icons';
import type { ActiveDoc, EditorMode, SaveStatus, TranslateFn } from '../types';

interface TopBarProps {
  t: TranslateFn;
  doc: ActiveDoc | null;
  mode: EditorMode;
  status: SaveStatus;
  canCreate: boolean;
  canUndo: boolean;
  canRedo: boolean;
  isDirty: boolean;
  isSaving: boolean;
  onModeChange: (mode: EditorMode) => void;
  onOpenModal: () => void;
  onNewModal: () => void;
  onGoWelcome: () => void;
  onUndo: () => void;
  onRedo: () => void;
  onSave: () => void;
}

const MODE_ORDER: EditorMode[] = ['text', 'markdown', 'mindmap'];

export function TopBar({
  t,
  doc,
  mode,
  status,
  canCreate,
  canUndo,
  canRedo,
  isDirty,
  isSaving,
  onModeChange,
  onOpenModal,
  onNewModal,
  onGoWelcome,
  onUndo,
  onRedo,
  onSave,
}: TopBarProps) {
  const activeIdx = Math.max(0, MODE_ORDER.indexOf(mode));

  const statusLabel =
    status === 'saving'
      ? t('status.saving')
      : status === 'dirty'
        ? t('status.dirty')
        : status === 'error'
          ? t('status.error')
          : status === 'external'
            ? t('status.external')
            : t('status.saved');

  return (
    <header className="mm-topbar">
      <div className="mm-topbar-left">
        <span className="mm-brand-rail" aria-hidden="true" />
        <button
          type="button"
          className="mm-brand-btn"
          onClick={onGoWelcome}
          title={t('action.welcome')}
          aria-label={t('action.welcome')}
        >
          <span className="mm-eyebrow">{t('brand.eyebrow')}</span>
          <span className="mm-doc-title" title={doc ? doc.path : t('brand.studio')}>
            {doc ? doc.name : t('brand.studio')}
          </span>
        </button>

        {doc && (
          <div className="mm-quick-file-actions">
            <button
              type="button"
              className="mm-icon-btn"
              onClick={onOpenModal}
              title={t('action.open')}
              aria-label={t('action.open')}
            >
              <IconFolderOpen size={16} />
            </button>
            <button
              type="button"
              className="mm-icon-btn"
              onClick={onNewModal}
              disabled={!canCreate}
              title={t('action.new')}
              aria-label={t('action.new')}
            >
              <IconFilePlus size={16} />
            </button>
          </div>
        )}
      </div>

      {doc ? (
        <div className="mm-topbar-center">
          <div
            className="mm-mode-switch"
            role="tablist"
            aria-label={t('mode.tablistLabel')}
            style={{ '--mm-active-index': activeIdx } as React.CSSProperties}
          >
            <span className="mm-mode-thumb" aria-hidden="true" />
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'text'}
              className={`mm-mode-tab${mode === 'text' ? ' is-active' : ''}`}
              onClick={() => onModeChange('text')}
              title={`${t('mode.text')} (Ctrl/Cmd+1 · Alt+1)`}
            >
              <span className="mm-mode-num">01</span>
              <IconPlainText size={15} />
              <span className="mm-mode-label">{t('mode.text')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'markdown'}
              className={`mm-mode-tab${mode === 'markdown' ? ' is-active' : ''}`}
              onClick={() => onModeChange('markdown')}
              title={`${t('mode.markdown')} (Ctrl/Cmd+2 · Alt+2)`}
            >
              <span className="mm-mode-num">02</span>
              <IconMarkdown size={15} />
              <span className="mm-mode-label">{t('mode.markdown')}</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'mindmap'}
              className={`mm-mode-tab${mode === 'mindmap' ? ' is-active' : ''}`}
              onClick={() => onModeChange('mindmap')}
              title={`${t('mode.mindmap')} (Ctrl/Cmd+3 · Alt+3)`}
            >
              <span className="mm-mode-num">03</span>
              <IconMindmap size={15} />
              <span className="mm-mode-label">{t('mode.mindmap')}</span>
            </button>
          </div>
        </div>
      ) : (
        <div className="mm-topbar-center mm-topbar-spacer" />
      )}

      <div className="mm-topbar-right">
        {doc ? (
          <>
            <span className={`mm-status-pill is-${status}`} title={doc.path}>
              <span className="mm-status-dot" aria-hidden="true" />
              <span>{statusLabel}</span>
            </span>

            <div className="mm-action-cluster">
              <button
                type="button"
                className="mm-icon-btn"
                onClick={onUndo}
                disabled={!canUndo}
                title={`${t('action.undo')} (Ctrl/Cmd+Z)`}
                aria-label={t('action.undo')}
              >
                <IconUndo size={16} />
              </button>
              <button
                type="button"
                className="mm-icon-btn"
                onClick={onRedo}
                disabled={!canRedo}
                title={`${t('action.redo')} (Ctrl/Cmd+Shift+Z)`}
                aria-label={t('action.redo')}
              >
                <IconRedo size={16} />
              </button>
            </div>

            <button
              type="button"
              className={`mm-btn mm-btn-primary mm-save-btn${isDirty ? ' is-dirty' : ''}`}
              onClick={onSave}
              disabled={isSaving}
              title={`${t('action.save')} (Ctrl/Cmd+S)`}
            >
              <IconSave size={15} />
              <span>{isSaving ? t('action.saving') : t('action.save')}</span>
            </button>
          </>
        ) : (
          <div className="mm-action-cluster">
            <button type="button" className="mm-btn mm-btn-ghost" onClick={onOpenModal}>
              <IconFolderOpen size={15} />
              <span>{t('action.open')}</span>
            </button>
            <button type="button" className="mm-btn mm-btn-primary" onClick={onNewModal} disabled={!canCreate}>
              <IconFilePlus size={15} />
              <span>{t('action.new')}</span>
            </button>
          </div>
        )}
      </div>
    </header>
  );
}

export function BrandBadge({ label }: { label: string }) {
  return (
    <span className="mm-badge-inline">
      <IconCompass size={14} />
      <span>{label}</span>
    </span>
  );
}
