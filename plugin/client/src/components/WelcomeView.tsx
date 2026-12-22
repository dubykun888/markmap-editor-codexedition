import * as React from 'react';
import {
  IconCompass,
  IconFilePlus,
  IconFolderOpen,
  IconMindmap,
  IconSpark,
} from '../icons';
import type { RecentFileItem, RootInfo, TranslateFn } from '../types';

interface WelcomeViewProps {
  t: TranslateFn;
  roots: RootInfo[];
  recent: RecentFileItem[];
  bootLoading: boolean;
  bootError: string | null;
  openingSample: boolean;
  onRetryBoot: () => void;
  onNewFile: (initialRoot?: string) => void;
  onOpenModal: (initialRoot?: string) => void;
  onOpenPath: (path: string) => void;
  onOpenSample: () => void;
}

function formatDir(fullPath: string): string {
  const normalized = fullPath.replace(/\\/g, '/');
  const idx = normalized.lastIndexOf('/');
  if (idx <= 0) return fullPath;
  const dir = fullPath.slice(0, idx);
  return dir.length > 46 ? `…${dir.slice(-45)}` : dir;
}

function formatRelativeTime(ts: number, t: TranslateFn): string {
  const diff = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return t('welcome.justNow');
  if (mins < 60) return `${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  return new Date(ts).toLocaleDateString();
}

export function WelcomeView({
  t,
  roots,
  recent,
  bootLoading,
  bootError,
  openingSample,
  onRetryBoot,
  onNewFile,
  onOpenModal,
  onOpenPath,
  onOpenSample,
}: WelcomeViewProps) {
  const hasSamplesRoot = roots.some((r) => r.kind === 'samples');

  return (
    <div className="mm-welcome">
      <div className="mm-welcome-rail" aria-hidden="true">
        <span className="mm-rail-coord">N 31°14′</span>
        <span className="mm-rail-line" />
        <span className="mm-rail-coord">FOLIO 01</span>
        <span className="mm-rail-line" />
        <span className="mm-rail-coord">E 121°28′</span>
      </div>

      <div className="mm-welcome-scroll">
        <div className="mm-welcome-inner">
          <section className="mm-hero">
            <div className="mm-hero-meta">
              <span className="mm-hero-eyebrow">{t('welcome.eyebrow')}</span>
              <span className="mm-hero-tick" aria-hidden="true" />
              <span className="mm-hero-index">01 / 02 / 03</span>
            </div>

            <h1 className="mm-hero-title">{t('welcome.headline')}</h1>
            <p className="mm-hero-subline">{t('welcome.subline')}</p>

            {bootError ? (
              <div className="mm-inline-alert" role="alert">
                <span>{bootError || t('welcome.bootError')}</span>
                <button type="button" className="mm-btn mm-btn-ghost" onClick={onRetryBoot}>
                  {t('welcome.retry')}
                </button>
              </div>
            ) : (
              <div className="mm-hero-actions">
                <button
                  type="button"
                  className="mm-btn mm-btn-primary mm-btn-lg"
                  onClick={() => onNewFile()}
                  disabled={bootLoading || !roots.some((root) => root.canCreate !== false)}
                >
                  <IconFilePlus size={17} />
                  <span>{t('welcome.newMap')}</span>
                </button>
                <button
                  type="button"
                  className="mm-btn mm-btn-surface mm-btn-lg"
                  onClick={() => onOpenModal()}
                  disabled={bootLoading}
                >
                  <IconFolderOpen size={17} />
                  <span>{t('welcome.openFile')}</span>
                </button>
                {hasSamplesRoot && (
                  <button
                    type="button"
                    className="mm-btn mm-btn-ghost mm-btn-lg"
                    onClick={onOpenSample}
                    disabled={bootLoading || openingSample}
                  >
                    <IconSpark size={16} />
                    <span>{openingSample ? t('welcome.loadingSample') : t('welcome.openSample')}</span>
                  </button>
                )}
              </div>
            )}

            <p className="mm-hero-shortcuts">{t('welcome.shortcutsHint')}</p>
          </section>

          <div className="mm-welcome-grid">
            <section className="mm-section">
              <div className="mm-section-head">
                <h2 className="mm-section-title">{t('welcome.recentTitle')}</h2>
                <span className="mm-section-rule" aria-hidden="true" />
                <span className="mm-section-count">{String(recent.length).padStart(2, '0')}</span>
              </div>

              {recent.length === 0 ? (
                <div className="mm-empty-sheet">
                  <IconMindmap size={20} className="mm-empty-icon" />
                  <p>{t('welcome.recentEmpty')}</p>
                </div>
              ) : (
                <div className="mm-recent-grid">
                  {recent.map((item, idx) => (
                    <button
                      key={item.path}
                      type="button"
                      className="mm-atlas-card"
                      onClick={() => onOpenPath(item.path)}
                      title={item.path}
                    >
                      <div className="mm-atlas-card-top">
                        <span className="mm-atlas-index">{String(idx + 1).padStart(2, '0')}</span>
                        <span className="mm-atlas-time">{formatRelativeTime(item.openedAt, t)}</span>
                      </div>
                      <div className="mm-atlas-name">{item.name}</div>
                      <div className="mm-atlas-path">{formatDir(item.path)}</div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="mm-section">
              <div className="mm-section-head">
                <h2 className="mm-section-title">{t('welcome.rootsTitle')}</h2>
                <span className="mm-section-rule" aria-hidden="true" />
                <span className="mm-section-count">{String(roots.length).padStart(2, '0')}</span>
              </div>

              {bootLoading ? (
                <div className="mm-skeleton-stack" aria-busy="true" aria-label={t('welcome.bootLoading')}>
                  <div className="mm-skeleton-line" />
                  <div className="mm-skeleton-line is-short" />
                  <div className="mm-skeleton-line" />
                </div>
              ) : roots.length === 0 ? (
                <div className="mm-empty-sheet">
                  <IconCompass size={20} className="mm-empty-icon" />
                  <p>{t('welcome.rootsEmpty')}</p>
                </div>
              ) : (
                <div className="mm-roots-list">
                  {roots.map((root) => {
                    const kindKey = root.canCreate === false ? 'welcome.rootKind.file' : `welcome.rootKind.${root.kind}`;
                    const kindLabel = t(kindKey) === kindKey ? root.kind : t(kindKey);
                    return (
                      <button
                        key={root.id}
                        type="button"
                        className="mm-root-row"
                        onClick={() => onOpenModal(root.path)}
                        title={root.path}
                      >
                        <div className="mm-root-row-main">
                          <span className="mm-root-title">{root.title}</span>
                          <span className="mm-root-kind">{kindLabel}</span>
                        </div>
                        <span className="mm-root-path">{root.path}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
