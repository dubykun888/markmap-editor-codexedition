import * as React from 'react';
import { analyzeOutline, getNode, removeNode } from '../model';
import { api, RpcError } from '../api';
import { syncEditorUrl } from '../browser';
import { canQuote, isApp, quoteDraft } from '../bridge';
import { IconAlert } from '../icons';
import {
  getRecoveries,
  loadAutoAlign,
  loadLastMode,
  loadRecentFiles,
  pathKey,
  recordRecentFile,
  recordRecovery,
  removeRecentFile,
  saveAutoAlign,
  saveLastMode,
  subscribeRecoveries,
} from '../storage';
import type {
  ActiveDoc,
  ConflictState,
  EditorMode,
  OpenResult,
  RecentFileItem,
  RootInfo,
  SaveStatus,
  ToastMessage,
  TranslateFn,
} from '../types';
import {
  DeleteNodeDialog,
  NewFileModal,
  OpenFileModal,
  QuoteDialog,
  UnsavedDialog,
} from './Dialogs';
import { MarkdownPane } from './MarkdownPane';
import { ExportDialog } from './ExportDialog';
import type { ExportFormat } from '../exportMap';
import { MindmapPane, type MindmapEditor } from './MindmapPane';
import type { MapView } from '../mapView';
import { RecoveryNotice } from './RecoveryNotice';
import { PlainTextPane } from './PlainTextPane';
import { TopBar } from './TopBar';
import { WelcomeView } from './WelcomeView';

interface MarkmapPageProps {
  t: TranslateFn;
  initialFile?: string | null;
  initialMode?: EditorMode;
}

interface HistoryState {
  past: string[];
  future: string[];
  lastPushAt: number;
}

type Destination =
  | { kind: 'open' | 'disk'; path: string }
  | { kind: 'home' };

interface DraftSnapshot {
  instance: number | undefined;
  version: number;
}

interface Navigation extends DraftSnapshot {
  kind: 'open' | 'new' | 'sample' | 'auto' | 'disk';
  generation: number;
  controller: AbortController;
}

interface PendingLeave extends DraftSnapshot {
  target: Destination;
}

interface PendingDelete extends DraftSnapshot {
  revision: string | null;
  nodeId: string;
  label: string;
  rawLabel: string;
  childCount: number;
}

// Event handlers and promise continuations need the same value, even before
// React commits a batched update. Never write to these refs during render.
function useLiveState<T>(initial: T) {
  const [value, render] = React.useState(initial);
  const ref = React.useRef(initial);
  const set = React.useCallback((next: T) => {
    ref.current = next;
    render(next);
  }, []);
  return [value, set, ref] as const;
}

function documentFrom(file: OpenResult, instance: number): ActiveDoc {
  const { text, ...metadata } = file;
  return { ...metadata, baseline: text, instance };
}

function isModified(doc: ActiveDoc | null, draft: string, titleDirty: boolean, saving: string | null) {
  // Undo can return to the old baseline while a different snapshot is
  // being written. Leaving now would silently lose that undo.
  return !!doc && (titleDirty || draft !== doc.baseline || (saving !== null && draft !== saving));
}

const MAX_HISTORY = 120;
const COALESCE_MS = 600;
const POLL_INTERVAL_MS = 10_000;

function formatRpcError(t: TranslateFn, err: unknown): string {
  if (err instanceof RpcError) {
    const key = `err.${err.code}`;
    const localized = t(key);
    return localized !== key ? localized : err.message;
  }
  return err instanceof Error ? err.message : t('err.IO_ERROR');
}

export function MarkmapPage({ t, initialFile, initialMode }: MarkmapPageProps) {
  const rootRef = React.useRef<HTMLDivElement | null>(null);

  const [roots, setRoots] = React.useState<RootInfo[]>([]);
  const destinations = roots.filter((root) => root.canCreate !== false);
  const [bootLoading, setBootLoading] = React.useState(true);
  const [bootError, setBootError] = React.useState<string | null>(null);
  const [openingSample, setOpeningSample] = React.useState(false);

  const [recent, setRecent] = React.useState<RecentFileItem[]>(() => loadRecentFiles());
  const [mode, setMode] = React.useState<EditorMode>(() => initialMode ?? loadLastMode());

  const [doc, setDoc, docRef] = useLiveState<ActiveDoc | null>(null);
  // Keep the camera across source edits and reloads, never between files.
  const mapView = React.useMemo<MapView>(() => ({}), [doc?.path]);
  const [autoAlign, setAutoAlign] = React.useState(loadAutoAlign);
  const [draft, setDraft, draftRef] = useLiveState('');
  const [titleDirty, setTitleDirty, titleDirtyRef] = useLiveState(false);
  const [history, setHistory, historyRef] = useLiveState<HistoryState>({
    past: [], future: [], lastPushAt: 0,
  });

  const [savingText, setSavingText, savingRef] = useLiveState<string | null>(null);
  const isSaving = savingText !== null;
  const [saveError, setSaveError] = React.useState<string | null>(null);
  const [conflict, setConflict, conflictRef] = useLiveState<ConflictState | null>(null);
  const [recoveries, setRecoveries] = React.useState(getRecoveries);
  const visibleCopies = doc ? recoveries.filter((copy) => copy.source === doc.path) : recoveries;
  const [toasts, setToasts] = React.useState<ToastMessage[]>([]);
  const [manualQuote, setManualQuote] = React.useState<string | null>(null);
  const [exportSvg, setExportSvg] = React.useState<SVGSVGElement | null>(null);
  const [lastFormat, setLastFormat] = React.useState<ExportFormat>('png');

  const [fileModal, setFileModal] = React.useState<{ nav: Navigation; root?: string } | null>(null);
  const [pendingLeave, setPendingLeave, leaveRef] = useLiveState<PendingLeave | null>(null);
  const [deleteConfirm, setDeleteConfirm, deleteRef] = useLiveState<PendingDelete | null>(null);

  const editorRef = React.useRef<MindmapEditor | null>(null);
  const instanceRef = React.useRef(0);
  const versionRef = React.useRef(0);
  const navGeneration = React.useRef(0);
  const navigation = React.useRef<Navigation | null>(null);
  const saveGeneration = React.useRef(0);
  const bootstrapRef = React.useRef<AbortController | null>(null);
  const toastIdRef = React.useRef(0);
  const toastTimersRef = React.useRef<Set<number>>(new Set());

  const isDirty = isModified(doc, draft, titleDirty, savingText);
  const hasLocalChanges = React.useCallback(() =>
    isModified(docRef.current, draftRef.current, titleDirtyRef.current, savingRef.current), []);
  const commitTitle = React.useCallback(() => editorRef.current?.commitTitle() ?? true, []);

  const outline = React.useMemo(() => analyzeOutline(draft), [draft]);

  const status: SaveStatus = React.useMemo(() => {
    if (isSaving) return 'saving';
    if (conflict) return 'external';
    if (saveError) return 'error';
    if (isDirty) return 'dirty';
    return 'saved';
  }, [isSaving, conflict, saveError, isDirty]);

  const pushToast = React.useCallback((tone: ToastMessage['tone'], text: string) => {
    const id = ++toastIdRef.current;
    setToasts((prev) => [...prev.slice(-2), { id, tone, text }]);
    const timer = window.setTimeout(() => {
      toastTimersRef.current.delete(timer);
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3400);
    toastTimersRef.current.add(timer);
  }, []);

  const handleQuoteNode = React.useCallback(async (text: string) => {
    const active = docRef.current?.instance;
    try {
      if (canQuote()) {
        if (await quoteDraft(text)) {
          pushToast('success', t('chat.quoteSent'));
          return;
        }
      } else {
        await navigator.clipboard.writeText(text);
        pushToast('success', t('chat.quoteCopied'));
        return;
      }
    } catch {
      // Clipboard access can be denied in an embedded browser.
    }
    if (active === docRef.current?.instance) setManualQuote(text);
  }, [pushToast, t]);

  React.useEffect(() => subscribeRecoveries((copies, added) => {
    setRecoveries(copies);
    if (added && docRef.current && docRef.current.path !== added.source) {
      const name = added.source.split(/[\\/]/).pop() ?? added.source;
      pushToast('warn', t('recovery.onHome', { name }));
    }
  }), [pushToast, t]);

  React.useEffect(() => {
    return () => {
      bootstrapRef.current?.abort();
      navigation.current?.controller.abort();
      navigation.current = null;
      ++navGeneration.current;
      ++saveGeneration.current;
      toastTimersRef.current.forEach((timer) => window.clearTimeout(timer));
      toastTimersRef.current.clear();
    };
  }, []);

  const snapshot = React.useCallback((): DraftSnapshot => ({
    instance: docRef.current?.instance,
    version: versionRef.current,
  }), []);

  const matchesDraft = React.useCallback((stamp: DraftSnapshot) =>
    stamp.instance === docRef.current?.instance && stamp.version === versionRef.current, []);

  // A navigation owns the entire chain, including the picker, list or stat
  // preceding open. A background check never supersedes a user's navigation.
  const endNavigation = React.useCallback(() => {
    ++navGeneration.current;
    navigation.current?.controller.abort();
    navigation.current = null;
    setFileModal(null);
    setOpeningSample(false);
    setPendingLeave(null);
  }, []);

  const beginNavigation = React.useCallback((kind: Navigation['kind']) => {
    endNavigation();
    if (kind !== 'auto') setDeleteConfirm(null);
    const nav: Navigation = {
      ...snapshot(), kind, generation: navGeneration.current, controller: new AbortController(),
    };
    navigation.current = nav;
    return nav;
  }, [endNavigation, snapshot]);

  const isCurrent = React.useCallback((nav: Navigation) =>
    nav.generation === navGeneration.current && nav.instance === docRef.current?.instance, []);

  const replaceDocument = React.useCallback((opened: OpenResult | null) => {
    endNavigation();
    ++saveGeneration.current;
    ++instanceRef.current;
    setSavingText(null);
    setDeleteConfirm(null);
    setDoc(opened && documentFrom(opened, instanceRef.current));
    setDraft(opened?.text ?? '');
    setTitleDirty(false);
    setHistory({ past: [], future: [], lastPushAt: 0 });
    setSaveError(null);
    setConflict(null);
    setManualQuote(null);
    setExportSvg(null);
    if (opened) setRecent(recordRecentFile({ path: opened.path, name: opened.name }));
  }, [endNavigation]);

  const askToLeave = React.useCallback((target: Destination) => {
    endNavigation();
    setDeleteConfirm(null);
    if (commitTitle()) setPendingLeave({ ...snapshot(), target });
  }, [commitTitle, endNavigation, snapshot]);

  const openPath = React.useCallback(async (nav: Navigation, path: string) => {
    if (!isCurrent(nav)) return;
    const reload = nav.kind === 'auto' || nav.kind === 'disk';
    try {
      const opened = await api.open(path, nav.controller.signal);
      if (!isCurrent(nav)) return;
      const active = docRef.current;
      if (reload && (active?.path !== path || opened.path !== path)) {
        throw new RpcError('INVALID_REQUEST', t('err.INVALID_REQUEST'));
      }
      if (!matchesDraft(nav) || (nav.kind === 'auto' && hasLocalChanges())) {
        if (nav.kind === 'auto' && active) {
          setConflict({ instance: active.instance, reason: 'external_change' });
        } else {
          // Re-read after the user decides. The result in hand can itself
          // become stale while the confirmation is on screen.
          askToLeave({ kind: reload ? 'disk' : 'open', path });
        }
        return;
      }
      replaceDocument(opened);
      if (reload) pushToast('info', t(nav.kind === 'auto' ? 'conflict.externalReloaded' : 'toast.loadedDisk'));
    } catch (err) {
      if (!isCurrent(nav)) return;
      const missing = err instanceof RpcError && err.code === 'NOT_FOUND';
      if (missing) setRecent(removeRecentFile(path));
      if (reload && docRef.current) {
        setConflict({ instance: docRef.current.instance, reason: missing ? 'external_deleted' : 'external_change' });
      }
      if (nav.kind !== 'auto') {
        pushToast('error', t('toast.openFailed', { msg: formatRpcError(t, err) }));
      }
    } finally {
      if (isCurrent(nav)) endNavigation();
    }
  }, [askToLeave, endNavigation, hasLocalChanges, isCurrent, matchesDraft, pushToast, replaceDocument, t]);

  const runBootstrap = React.useCallback(async () => {
    bootstrapRef.current?.abort();
    const controller = new AbortController();
    bootstrapRef.current = controller;
    const generation = navGeneration.current;
    setBootLoading(true);
    setBootError(null);
    try {
      const res = await api.bootstrap(controller.signal);
      if (controller.signal.aborted) return;
      setRoots(res.roots.map((root) => (
        root.kind === 'samples' || root.kind === 'documents'
          ? { ...root, title: t(`welcome.rootKind.${root.kind}`) }
          : root
      )));
      if (initialFile && !docRef.current && generation === navGeneration.current && !navigation.current) {
        await openPath(beginNavigation('open'), initialFile);
      }
    } catch (err) {
      if (!controller.signal.aborted) setBootError(formatRpcError(t, err));
    } finally {
      if (!controller.signal.aborted) setBootLoading(false);
    }
  }, [beginNavigation, initialFile, openPath, t]);

  React.useEffect(() => {
    void runBootstrap();
  }, [runBootstrap]);

  React.useEffect(() => {
    if (!isApp && !bootLoading && !bootError) syncEditorUrl(doc?.path ?? null, mode);
  }, [bootLoading, bootError, doc?.path, mode]);

  React.useEffect(() => {
    document.title = doc ? `${isDirty ? '• ' : ''}${doc.name} · Markmap` : t('brand.studio');
  }, [doc?.name, isDirty, t]);

  const handleModeChange = React.useCallback((nextMode: EditorMode) => {
    if (!commitTitle()) return;
    setMode(nextMode);
    saveLastMode(nextMode);
    // The focused editor pane unmounts on a keyboard mode switch. Return
    // focus to the studio shell so a following Ctrl+1/2/3 or Ctrl+S still
    // belongs to this tab.
    requestAnimationFrame(() => {
      const root = rootRef.current;
      if (root && !root.contains(document.activeElement)) root.focus({ preventScroll: true });
    });
  }, [commitTitle]);

  // Include uncommitted inspector input and undo/redo in the same version
  // series. Typing and reverting still invalidates an earlier decision.
  const markEdited = React.useCallback(() => {
    ++versionRef.current;
    setDeleteConfirm(null);
    setPendingLeave(null);
  }, []);

  const onTitleChange = React.useCallback((dirty: boolean) => {
    markEdited();
    setTitleDirty(dirty);
  }, [markEdited]);

  const updateDraft = React.useCallback((nextText: string, immediate = false) => {
    const prevText = draftRef.current;
    if (nextText === prevText) return;
    markEdited();
    const now = Date.now();
    const prev = historyRef.current;
    const coalesce = !immediate && prev.past.length > 0 && now - prev.lastPushAt < COALESCE_MS;
    setDraft(nextText);
    setSaveError(null);
    setHistory({
      past: coalesce ? prev.past : [...prev.past, prevText].slice(-MAX_HISTORY),
      future: [],
      lastPushAt: immediate ? 0 : now,
    });
  }, [markEdited]);

  const handleUndo = React.useCallback(() => {
    if (!commitTitle()) return;
    const { past, future } = historyRef.current;
    if (!past.length) return;
    markEdited();
    setHistory({
      past: past.slice(0, -1),
      future: [draftRef.current, ...future].slice(0, MAX_HISTORY),
      lastPushAt: 0,
    });
    setDraft(past[past.length - 1]);
    // Outline IDs are line-based, so an undo can make the previous selection
    // point at a different node. Clear it rather than silently selecting one.
    editorRef.current?.selectNode(null);
    setSaveError(null);
  }, [commitTitle, markEdited]);

  const handleRedo = React.useCallback(() => {
    if (!commitTitle()) return;
    const { past, future } = historyRef.current;
    if (!future.length) return;
    markEdited();
    setHistory({
      past: [...past, draftRef.current].slice(-MAX_HISTORY),
      future: future.slice(1),
      lastPushAt: 0,
    });
    setDraft(future[0]);
    editorRef.current?.selectNode(null);
    setSaveError(null);
  }, [commitTitle, markEdited]);

  // A save can update its own baseline even when typing continues. Only
  // saving the exact, still-current draft can authorize a subsequent leave.
  const performSave = React.useCallback(async (force = false): Promise<boolean> => {
    const active = docRef.current;
    if (!active || savingRef.current !== null || !commitTitle()) return false;
    const read = navigation.current;
    if (read?.kind === 'auto' || read?.kind === 'disk') endNavigation();
    const generation = ++saveGeneration.current;
    const ownsSave = () =>
      generation === saveGeneration.current && docRef.current?.instance === active.instance;
    const text = draftRef.current;
    const stamp = snapshot();
    setSavingText(text);
    setSaveError(null);
    try {
      const saved = await api.save({
        path: active.path, text, expectedRevision: active.revision, force,
      });
      if (!ownsSave()) return false;
      if (saved.path !== active.path || saved.text !== text) {
        throw new RpcError('INVALID_REQUEST', t('err.INVALID_REQUEST'));
      }
      if (saved.revision !== active.revision) setDeleteConfirm(null);
      setDoc(documentFrom(saved, active.instance));
      setConflict(null);
      if (!matchesDraft(stamp) || hasLocalChanges()) return false;
      pushToast('success', force ? t('toast.forceSaved') : t('toast.saved', { name: saved.name }));
      return true;
    } catch (err) {
      // A recovery file belongs to the original path even after navigation.
      // All other state, including overwrite controls, belongs to the request.
      if (err instanceof RpcError) recordRecovery(active.path, err.details.recoveryFile);
      if (!ownsSave()) return false;
      if (err instanceof RpcError && err.code === 'CONFLICT') {
        setConflict({
          instance: active.instance,
          reason: err.details.current === null ? 'external_deleted' : 'save_conflict',
        });
        return false;
      }
      const msg = formatRpcError(t, err);
      setSaveError(msg);
      pushToast('error', t('toast.saveFailed', { msg }));
      return false;
    } finally {
      if (ownsSave()) setSavingText(null);
    }
  }, [commitTitle, endNavigation, hasLocalChanges, matchesDraft, pushToast, snapshot, t]);

  const checkExternalChange = React.useCallback(async () => {
    const active = docRef.current;
    if (!active || savingRef.current !== null || navigation.current || leaveRef.current) return;
    const nav = beginNavigation('auto');
    try {
      const st = await api.stat(active.path, nav.controller.signal);
      if (!isCurrent(nav) || st.path !== active.path) return;
      if (!st.exists) {
        setConflict({ instance: active.instance, reason: 'external_deleted' });
      } else if (st.revision && st.revision !== active.revision) {
        const hasCopy = getRecoveries().some((copy) => copy.source === active.path);
        if (!matchesDraft(nav) || hasLocalChanges() || conflictRef.current || hasCopy) {
          setConflict({ instance: active.instance, reason: 'external_change' });
        } else {
          setDeleteConfirm(null);
          await openPath(nav, active.path);
        }
      } else if (conflictRef.current?.reason === 'external_deleted') {
        setConflict(null);
      }
    } catch {
      // Ignore transient stat poll errors.
    } finally {
      if (isCurrent(nav)) endNavigation();
    }
  }, [beginNavigation, endNavigation, hasLocalChanges, isCurrent, matchesDraft, openPath]);

  // Focus, visibilitychange, and 10s poll
  React.useEffect(() => {
    if (!doc) return;
    const onFocus = () => {
      checkExternalChange();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        checkExternalChange();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(checkExternalChange, POLL_INTERVAL_MS);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [doc?.path, checkExternalChange]);

  // beforeunload guard when dirty
  React.useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Global keyboard shortcuts (IME-aware)
  React.useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      const mod = e.ctrlKey || e.metaKey;
      // Browser tabs can reserve Ctrl/Cmd+number. Alt+number remains
      // available in those browsers, including where Option changes e.key.
      const altMode = e.altKey && !mod && !e.shiftKey && /^Digit[123]$/.test(e.code);
      if (!altMode && (!mod || e.altKey)) return;

      const key = altMode ? e.code.slice(-1) : e.key.toLowerCase();

      // A modal owns its shortcuts, including an in-flight save and continue.
      if (fileModal || pendingLeave || deleteConfirm || manualQuote || exportSvg) {
        if (key === 's') e.preventDefault();
        return;
      }

      if (key === 's') {
        if (docRef.current) {
          e.preventDefault();
          performSave(false);
        }
        return;
      }

      if (docRef.current) {
        if (key === 'f' && !e.shiftKey && editorRef.current) {
          e.preventDefault();
          editorRef.current.openSearch();
          return;
        }
        if (key === 'e' && e.shiftKey && editorRef.current) {
          e.preventDefault();
          editorRef.current.openExport();
          return;
        }
        if ((key === 'z' || key === 'y') && (e.target as HTMLElement)?.id === 'mm-map-query') return;
        if (key === '1') {
          e.preventDefault();
          handleModeChange('text');
          return;
        }
        if (key === '2') {
          e.preventDefault();
          handleModeChange('markdown');
          return;
        }
        if (key === '3') {
          e.preventDefault();
          handleModeChange('mindmap');
          return;
        }

        // Undo / redo apply to the shared document history even while the
        // inspector rename box has focus. handleUndo commits a pending title
        // first, so Ctrl+Z after an Xmind add/rename reverts that whole edit
        // instead of getting lost in an empty native input undo stack.
        if (key === 'z' && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if ((key === 'z' && e.shiftKey) || (key === 'y' && e.ctrlKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    handleModeChange,
    handleUndo,
    handleRedo,
    performSave,
    fileModal,
    pendingLeave,
    deleteConfirm,
    manualQuote,
    exportSvg,
  ]);

  const continueTo = (target: Destination) => {
    if (target.kind === 'home') {
      replaceDocument(null);
    } else {
      void openPath(beginNavigation(target.kind), target.path);
    }
  };

  const requestLeave = (target: Destination) => {
    if (!commitTitle()) return;
    if (hasLocalChanges()) askToLeave(target);
    else continueTo(target);
  };

  const handleOpenPathGuarded = (path: string, picker?: Navigation) => {
    if (docRef.current && pathKey(docRef.current.path) === pathKey(path)) {
      endNavigation();
      return;
    }
    if (picker && !matchesDraft(picker)) askToLeave({ kind: 'open', path });
    else requestLeave({ kind: 'open', path });
  };

  const handleGoWelcome = () => {
    if (docRef.current) requestLeave({ kind: 'home' });
    else endNavigation();
  };

  const showFileModal = (kind: 'open' | 'new', root?: string) => {
    if (commitTitle()) setFileModal({ nav: beginNavigation(kind), root });
  };

  const handleOpenSample = async () => {
    const samplesRoot = roots.find((r) => r.kind === 'samples');
    if (!samplesRoot) return;
    const nav = beginNavigation('sample');
    setOpeningSample(true);
    try {
      const listed = await api.list(samplesRoot.path, nav.controller.signal);
      if (!isCurrent(nav)) return;
      const preferred =
        listed.files.find((f) => f.name.toLowerCase() === 'welcome.md') ?? listed.files[0];
      if (!preferred) {
        pushToast('warn', t('openModal.empty'));
        return;
      }
      await openPath(nav, preferred.path);
    } catch (err) {
      if (isCurrent(nav)) pushToast('error', t('toast.openFailed', { msg: formatRpcError(t, err) }));
    } finally {
      if (isCurrent(nav)) endNavigation();
    }
  };

  const handleLoadDiskVersion = () => {
    const active = docRef.current;
    if (!active || !conflict || conflict !== conflictRef.current ||
        conflict.instance !== active.instance || savingRef.current !== null || !commitTitle()) return;
    continueTo({ kind: 'disk', path: active.path });
  };

  const finishLeave = async (pending: PendingLeave, save: boolean) => {
    if (leaveRef.current !== pending || !matchesDraft(pending) || savingRef.current !== null) return;
    const ok = !save || await performSave();
    if (leaveRef.current !== pending) return;
    setPendingLeave(null);
    if (ok && matchesDraft(pending) && (!save || !hasLocalChanges())) {
      continueTo(pending.target);
    }
  };

  const rejectEdit = (code: string) => {
    const key = `err.${code}`;
    const msg = t(key) !== key ? t(key) : code;
    pushToast('warn', t('toast.editRejected', { msg }));
  };

  const applyEdit = (nextText: string, immediate = false) => {
    if (doc && doc.instance === docRef.current?.instance) updateDraft(nextText, immediate);
  };

  const confirmDelete = (pending: PendingDelete) => {
    if (deleteRef.current !== pending) return;
    setDeleteConfirm(null);
    const active = docRef.current;
    const text = draftRef.current;
    const node = getNode(text, pending.nodeId);
    if (!active || !matchesDraft(pending) || pending.revision !== active.revision ||
        !node || node.rawLabel !== pending.rawLabel) {
      rejectEdit('INVALID_NODE');
      return;
    }
    if (!editorRef.current?.canDelete(node)) return rejectEdit('UNSAFE_DELETE');
    const result = removeNode(text, pending.nodeId);
    if (!result.ok) return rejectEdit(result.error);
    updateDraft(result.text, true);
    editorRef.current?.selectNode(result.nodeId);
  };

  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      className="mm-studio"
    >
      <TopBar
        t={t}
        canCreate={destinations.length > 0}
        doc={doc}
        mode={mode}
        status={status}
        canUndo={history.past.length > 0}
        canRedo={history.future.length > 0}
        isDirty={isDirty}
        isSaving={isSaving}
        onModeChange={handleModeChange}
        onOpenModal={() => showFileModal('open')}
        onNewModal={() => showFileModal('new')}
        onGoWelcome={handleGoWelcome}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onSave={() => performSave(false)}
      />

      {doc && conflict && (
        <div className="mm-conflict-bar" role="alert">
          <div className="mm-conflict-copy">
            <IconAlert size={16} className="mm-conflict-icon" />
            <div>
              <strong>{t('conflict.title')}</strong>
              <span className="mm-conflict-desc">
                {conflict.reason === 'external_deleted'
                  ? t('conflict.descDeleted')
                  : t('conflict.descChanged')}
              </span>
            </div>
          </div>
          <div className="mm-conflict-actions">
            {conflict.reason !== 'external_deleted' && (
              <button
                type="button"
                className="mm-btn mm-btn-surface mm-btn-sm"
                disabled={isSaving}
                onClick={handleLoadDiskVersion}
              >
                {t('conflict.loadDisk')}
              </button>
            )}
            <button
              type="button"
              className="mm-btn mm-btn-warn mm-btn-sm"
              disabled={isSaving}
              onClick={() => {
                if (conflictRef.current === conflict && conflict.instance === docRef.current?.instance) {
                  void performSave(true);
                }
              }}
            >
              {t('conflict.forceSave')}
            </button>
          </div>
        </div>
      )}

      {visibleCopies.length > 0 && (
        <RecoveryNotice
          t={t}
          copies={visibleCopies}
          home={!doc}
          error={saveError}
        />
      )}

      <main className="mm-workspace">
        {!doc ? (
          <WelcomeView
            t={t}
            roots={roots}
            recent={recent}
            bootLoading={bootLoading}
            bootError={bootError}
            openingSample={openingSample}
            onRetryBoot={runBootstrap}
            onNewFile={(root) => showFileModal('new', root)}
            onOpenModal={(root) => showFileModal('open', root)}
            onOpenPath={handleOpenPathGuarded}
            onOpenSample={handleOpenSample}
          />
        ) : mode === 'text' ? (
          <PlainTextPane
            t={t}
            draft={draft}
            stats={outline.stats}
            onChange={applyEdit}
          />
        ) : mode === 'markdown' ? (
          <MarkdownPane
            t={t}
            draft={draft}
            documentPath={doc.path}
            stats={outline.stats}
            onChange={applyEdit}
          />
        ) : (
          <MindmapPane
            key={doc.instance}
            view={mapView}
            autoAlign={autoAlign}
            onExport={setExportSvg}
            onAutoAlign={(enabled) => {
              setAutoAlign(enabled);
              saveAutoAlign(enabled);
            }}
            t={t}
            draft={draft}
            documentPath={doc.path}
            outline={outline}
            editorRef={editorRef}
            onTitleChange={(dirty) => {
              if (doc.instance === docRef.current?.instance) onTitleChange(dirty);
            }}
            onApplyEdit={(nextText) => applyEdit(nextText, true)}
            onEditRejected={rejectEdit}
            onEditSource={() => handleModeChange('text')}
            onQuoteToChat={handleQuoteNode}
            onRequestDeleteConfirm={(node, childCount) => {
              if (doc.instance !== docRef.current?.instance || draft !== draftRef.current) return;
              setDeleteConfirm({
                ...snapshot(), revision: doc.revision, nodeId: node.id,
                label: node.label, rawLabel: node.rawLabel, childCount,
              });
            }}
          />
        )}
      </main>

      {exportSvg && doc && (
        <ExportDialog t={t} svg={exportSvg} path={doc.path} lastFormat={lastFormat}
          onExported={setLastFormat} onClose={() => setExportSvg(null)}
          onDownload={(message) => { setExportSvg(null); pushToast('success', message); }} />
      )}

      {fileModal?.nav.kind === 'open' && (
        <OpenFileModal
          t={t}
          roots={roots}
          initialRoot={fileModal.root}
          onClose={() => { if (isCurrent(fileModal.nav)) endNavigation(); }}
          onSelectPath={(path) => {
            if (isCurrent(fileModal.nav)) handleOpenPathGuarded(path, fileModal.nav);
          }}
        />
      )}

      {fileModal?.nav.kind === 'new' && (
        <NewFileModal
          t={t}
          roots={destinations}
          initialRoot={fileModal.root}
          onClose={() => { if (isCurrent(fileModal.nav)) endNavigation(); }}
          onCreated={(file) => {
            if (!isCurrent(fileModal.nav)) return;
            if (!matchesDraft(fileModal.nav) || hasLocalChanges()) {
              askToLeave({ kind: 'open', path: file.path });
            } else {
              replaceDocument(file);
              pushToast('success', t('toast.created', { name: file.name }));
            }
          }}
        />
      )}

      {manualQuote && (
        <QuoteDialog t={t} text={manualQuote} onClose={() => setManualQuote(null)} />
      )}

      {pendingLeave && doc && (
        <UnsavedDialog
          t={t}
          docName={doc.name}
          saving={isSaving}
          onSaveAndContinue={() => finishLeave(pendingLeave, true)}
          onDiscard={() => finishLeave(pendingLeave, false)}
          onCancel={() => { if (leaveRef.current === pendingLeave) setPendingLeave(null); }}
        />
      )}

      {deleteConfirm && (
        <DeleteNodeDialog
          t={t}
          label={deleteConfirm.label}
          childCount={deleteConfirm.childCount}
          onConfirm={() => confirmDelete(deleteConfirm)}
          onCancel={() => { if (deleteRef.current === deleteConfirm) setDeleteConfirm(null); }}
        />
      )}

      <div className="mm-toast-stack" aria-live="polite" aria-atomic="true">
        {toasts.map((toast) => (
          <div key={toast.id} role="status" className={`mm-toast is-${toast.tone}`}>
            <span className="mm-toast-dot" aria-hidden="true" />
            <span>{toast.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
