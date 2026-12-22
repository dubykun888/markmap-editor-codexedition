import * as React from 'react';
import type { IPureNode } from 'markmap-common';
import { Transformer, builtInPlugins } from 'markmap-lib';
import { Markmap, type IMarkmapOptions } from 'markmap-view';
import DOMPurify from 'dompurify';
import { buildNodeChatQuote } from '../chatQuote';
import { canQuote } from '../bridge';
import {
  inlineStandaloneImages,
  resolveMarkdownImageUrl,
  rewriteHtmlImageSources,
} from '../images';
import {
  addChild,
  addSibling,
  demoteNode,
  moveNode,
  promoteNode,
  removeNode,
  renameNode,
  setTask,
  type EditResult,
  type OutlineAnalysis,
  type OutlineNode,
} from '../model';
import {
  IconAddChild,
  IconAddSibling,
  IconArrowDown,
  IconArrowUp,
  IconDemote,
  IconFit,
  IconMindmap,
  IconPromote,
  IconQuoteToChat,
  IconSidebarRight,
  IconTrash,
  IconZoomIn,
  IconZoomOut,
} from '../icons';
import type { TranslateFn } from '../types';

export interface MindmapEditor {
  commitTitle: () => boolean;
  selectNode: (id: string | null) => void;
  canDelete: (node: OutlineNode) => boolean;
}

interface MindmapPaneProps {
  t: TranslateFn;
  draft: string;
  /** Host absolute path of the open document; local images resolve beside it. */
  documentPath: string | null;
  outline: OutlineAnalysis;
  editorRef: React.Ref<MindmapEditor>;
  onTitleChange: (dirty: boolean) => void;
  onApplyEdit: (nextText: string) => void;
  onEditRejected: (code: string) => void;
  onEditSource: () => void;
  onQuoteToChat: (text: string) => Promise<void>;
  onRequestDeleteConfirm: (node: OutlineNode, childCount: number) => void;
}

const SAFE_PLUGIN_NAMES = new Set(['frontmatter', 'checkbox', 'sourceLines']);

function createOfflineTransformer(): Transformer {
  const safePlugins = builtInPlugins.filter((p) => SAFE_PLUGIN_NAMES.has(p.name));
  return new Transformer(safePlugins);
}

interface RenderIndex {
  outline: OutlineAnalysis;
  // null marks visible content that Core cannot uniquely identify.
  byLine: Map<number, OutlineNode | null>;
  missingPosition: boolean;
}

function startLine(payload: IPureNode['payload']): number | null {
  const match = typeof payload?.lines === 'string' && /^(\d+)(?:,\d+)?$/.exec(payload.lines);
  return match ? Number(match[1]) : null;
}

function prepareNodeTree(
  node: IPureNode,
  index: RenderIndex,
  resolveImage: (destination: string) => string | undefined,
  root = true
): IPureNode {
  // A list container shares the first item's line. A synthetic root may
  // carry the frontmatter title without corresponding to any source row.
  const tag = node.payload?.tag;
  // A standalone Markdown image is rendered by Markmap as a synthetic `img`
  // child, not as an editable Core node. It belongs to its parent heading's
  // span; ignoring it here keeps that parent's add/sibling/promote commands
  // available while the image remains part of the heading's Markdown block.
  if (tag !== 'ul' && tag !== 'ol' && tag !== 'img') {
    const line = startLine(node.payload);
    if (line === null) {
      if (!root && node.content) index.missingPosition = true;
    } else {
      const candidate = index.outline.byLine[line];
      const matches = candidate && tag === (candidate.kind === 'list' ? 'li' : 'h' + candidate.level);
      index.byLine.set(line, matches && !index.byLine.has(line) ? candidate : null);
    }
  }
  const cleanContent = typeof node.content === 'string'
    ? rewriteHtmlImageSources(DOMPurify.sanitize(node.content, {
        FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
        FORBID_ATTR: ['style', 'srcset', 'referrerpolicy'],
      }), resolveImage)
    : '';
  return {
    ...node,
    content: cleanContent,
    children: node.children?.map((child) => prepareNodeTree(child, index, resolveImage, false)) ?? [],
  };
}

function countDescendants(node: OutlineNode): number {
  let count = 0;
  for (const child of node.children) {
    count += 1 + countDescendants(child);
  }
  return count;
}

function resolveBranchPalette(hostEl: HTMLElement | null): string[] {
  const cs = hostEl ? window.getComputedStyle(hostEl) : window.getComputedStyle(document.documentElement);
  const readVar = (name: string, fallback: string) => {
    const val = cs.getPropertyValue(name).trim();
    return val || fallback;
  };
  const brand = readVar('--mm-brand', '#4D6CFA');
  const success = readVar('--mm-ok', '#2D7A6E');
  const warn = readVar('--mm-warn', '#C9823B');
  const secondary = readVar('--mm-fg-muted', '#6B7280');
  const error = readVar('--mm-err', '#C85A53');
  return [brand, success, warn, '#5D6D8E', error, secondary];
}

function mapTheme(host: HTMLElement | null): Pick<IMarkmapOptions, 'color' | 'duration'> {
  const palette = resolveBranchPalette(host);
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  return {
    duration: reducedMotion ? 0 : 260,
    color: (node) => {
      const depth = node.state?.depth ?? 0;
      return palette[depth % palette.length];
    },
  };
}

type FailurePhase = 'transform' | 'render';

function extractStartLine(nodeEl: Element | null): number | null {
  if (!nodeEl) return null;
  const bound = (nodeEl as any).__data__;
  const payload = bound?.data?.payload ?? bound?.payload;
  return payload?.tag === 'ul' || payload?.tag === 'ol' ? null : startLine(payload);
}

export function MindmapPane({
  t,
  draft,
  documentPath,
  outline,
  editorRef,
  onTitleChange,
  onApplyEdit,
  onEditRejected,
  onEditSource,
  onQuoteToChat,
  onRequestDeleteConfirm,
}: MindmapPaneProps) {
  const hostRef = React.useRef<HTMLDivElement | null>(null);
  const stageRef = React.useRef<HTMLDivElement | null>(null);
  const svgRef = React.useRef<SVGSVGElement | null>(null);
  const mmRef = React.useRef<Markmap | null>(null);
  const titleInputRef = React.useRef<HTMLInputElement | null>(null);
  const rendered = React.useRef<RenderIndex | null>(null);

  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [titleDraft, setTitleDraft] = React.useState<string | null>(null);
  const pendingTitle = React.useRef<string | null>(null);
  const composing = React.useRef(false);
  const refocusFrame = React.useRef<number | null>(null);
  const [inspectorOpen, setInspectorOpen] = React.useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 980 : true
  );
  const [themeTick, setThemeTick] = React.useState(0);
  const [failure, setFailure] = React.useState<{ outline: OutlineAnalysis; phase: FailurePhase } | null>(null);
  const error = failure?.outline === outline ? failure.phase : null;
  const hasError = !!error;
  const hasFittedRef = React.useRef(false);
  const fittedShapeRef = React.useRef<string | null>(null);
  const pendingFocusInputRef = React.useRef(false);
  const pendingFocusEndRef = React.useRef(false);
  const pointerDownPosRef = React.useRef<{ x: number; y: number } | null>(null);

  const transformer = React.useMemo(() => createOfflineTransformer(), []);
  const shapeKey = React.useMemo(
    () => outline.nodes.map((n) => `${n.parentId ?? ''}:${n.kind}:${n.level}`).join('|'),
    [outline]
  );

  const showFailure = (phase: FailurePhase) => {
    rendered.current = null;
    pendingFocusInputRef.current = false;
    pendingFocusEndRef.current = false;
    // A late paint failure must not discard text typed since setData started.
    if (pendingTitle.current === null && !composing.current) setSelectedId(null);
    setFailure({ outline, phase });
  };

  const focusStage = () => {
    if (pendingTitle.current !== null) return;
    stageRef.current?.focus({ preventScroll: true });
  };

  React.useEffect(() => () => {
    if (refocusFrame.current !== null) cancelAnimationFrame(refocusFrame.current);
  }, []);

  // Measure the actual map stage before keeping the inspector beside a narrow canvas.
  // A zero-width value belongs to a non-layout harness and is left untouched.
  React.useEffect(() => {
    const stage = hostRef.current?.querySelector('.mm-map-stage') as HTMLElement | null;
    const width = stage?.clientWidth ?? 0;
    if (width > 0 && width < 680) setInspectorOpen(false);
  }, []);

  const selectedNode = React.useMemo(
    () => (selectedId ? outline.nodes.find((n) => n.id === selectedId) ?? null : null),
    [outline.nodes, selectedId]
  );

  // Clear selection if node disappeared
  React.useEffect(() => {
    if (selectedId && !selectedNode) {
      setSelectedId(null);
    }
  }, [selectedId, selectedNode]);

  const placeTitleCaret = (input: HTMLInputElement, atEnd: boolean) => {
    input.focus();
    if (atEnd) {
      const end = input.value.length;
      input.setSelectionRange(end, end);
    } else {
      input.select();
    }
  };

  const focusTitleEditor = (atEnd: boolean) => {
    const input = titleInputRef.current;
    if (inspectorOpen && input) {
      pendingFocusInputRef.current = false;
      pendingFocusEndRef.current = false;
      placeTitleCaret(input, atEnd);
      return;
    }
    pendingFocusInputRef.current = true;
    pendingFocusEndRef.current = atEnd;
    setInspectorOpen(true);
  };

  React.useEffect(() => {
    if (selectedNode && pendingFocusInputRef.current) {
      pendingFocusInputRef.current = false;
      const atEnd = pendingFocusEndRef.current;
      pendingFocusEndRef.current = false;
      const frame = requestAnimationFrame(() => {
        const input = titleInputRef.current;
        if (input) placeTitleCaret(input, atEnd);
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [selectedNode?.id, selectedNode?.rawLabel, inspectorOpen, titleDraft]);

  // Refresh the SVG palette when the system theme changes.
  React.useEffect(() => {
    if (typeof document === 'undefined') return;
    let rafId = 0;
    const trigger = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => setThemeTick((n) => n + 1));
    };
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    mq?.addEventListener?.('change', trigger);
    return () => {
      cancelAnimationFrame(rafId);
      mq?.removeEventListener?.('change', trigger);
    };
  }, []);

  // Destroy a failed renderer. setData(null) would redraw its previous tree.
  React.useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg || hasError) return;
    let mm: Markmap;
    try {
      mm = Markmap.create(svg, {
        ...mapTheme(hostRef.current),
        autoFit: false,
        embedGlobalCSS: false,
        fitRatio: 0.9,
        maxWidth: 320,
        paddingX: 14,
        spacingHorizontal: 76,
        spacingVertical: 10,
      });
    } catch {
      showFailure('render');
      return;
    }
    mmRef.current = mm;
    hasFittedRef.current = false;
    fittedShapeRef.current = null;

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPosRef.current = { x: e.clientX, y: e.clientY };
    };

    const onClick = (e: MouseEvent) => {
      const down = pointerDownPosRef.current;
      pointerDownPosRef.current = null;
      if (down) {
        const dx = e.clientX - down.x;
        const dy = e.clientY - down.y;
        if (dx * dx + dy * dy > 25) return; // Pan drag, not a click
      }

      const target = e.target as Element | null;
      if (!target) return;

      // Preserve Markmap's own fold/unfold circle click
      if (target.tagName.toLowerCase() === 'circle' || pendingTitle.current !== null) return;

      const line = extractStartLine(target.closest('g.markmap-node'));
      const matched = line === null ? null : rendered.current?.byLine.get(line);
      setSelectedId(matched?.id ?? null);
      requestAnimationFrame(focusStage);
    };

    // Markmap stops bubbling dblclick at the foreignObject; capture it here
    // to offer Xmind-style quick rename on double-click.
    const onDoubleClick = (e: MouseEvent) => {
      if (pendingTitle.current !== null) return;
      const target = e.target as Element | null;
      if (!target || target.tagName.toLowerCase() === 'circle') return;
      const line = extractStartLine(target.closest('g.markmap-node'));
      const matched = line === null ? null : rendered.current?.byLine.get(line);
      if (!matched) return;
      setSelectedId(matched.id);
      pendingFocusInputRef.current = true;
      pendingFocusEndRef.current = false;
      setInspectorOpen(true);
      requestAnimationFrame(() => {
        pendingFocusInputRef.current = false;
        pendingFocusEndRef.current = false;
        const input = titleInputRef.current;
        if (input) placeTitleCaret(input, false);
      });
    };

    svg.addEventListener('pointerdown', onPointerDown);
    svg.addEventListener('click', onClick);
    svg.addEventListener('dblclick', onDoubleClick, true);

    return () => {
      svg.removeEventListener('pointerdown', onPointerDown);
      svg.removeEventListener('click', onClick);
      svg.removeEventListener('dblclick', onDoubleClick, true);
      mmRef.current = null;
      // A queued D3 zoom can try to measure a detached percentage-sized
      // SVG when switching modes immediately after fitting the map.
      mm.svg.interrupt();
      mm.destroy();
    };
  }, [hasError]);

  // Re-apply theme palette when theme changes
  React.useEffect(() => {
    const mm = mmRef.current;
    const frame = rendered.current;
    if (!mm || !frame) return;
    let current = true;
    const repaint = async () => {
      try {
        mm.setOptions(mapTheme(hostRef.current));
        await mm.renderData();
      } catch {
        if (current && mmRef.current === mm && rendered.current === frame) showFailure('render');
      }
    };
    void repaint();
    return () => { current = false; };
  }, [themeTick]);

  // Transform & render data whenever draft changes (never feeds back to state)
  React.useEffect(() => {
    const mm = mmRef.current;
    const svg = svgRef.current;
    if (!mm || !svg || hasError) return;
    setFailure(null);
    if (outline.nodes.length === 0) {
      hasFittedRef.current = false;
      fittedShapeRef.current = null;
      return;
    }

    let current = true;
    let imageFitTimer: number | undefined;
    const onImageLoad = (event: Event) => {
      const target = event.target as Element | null;
      if (!target || target.tagName?.toLowerCase() !== 'img') return;
      if (imageFitTimer !== undefined) window.clearTimeout(imageFitTimer);
      // Markmap's own ResizeObserver lays the nodes out again ~100ms after
      // the image changes the foreignObject size; fit after that relayout.
      imageFitTimer = window.setTimeout(() => {
        imageFitTimer = undefined;
        if (current && mmRef.current === mm) mm.fit().catch(() => {});
      }, 240);
    };
    svg.addEventListener('load', onImageLoad, true);
    const draw = async () => {
      let phase: FailurePhase = 'transform';
      try {
        // Strip a leading BOM only from the copy consumed by the parser.
        const { root } = transformer.transform(inlineStandaloneImages(draft.replace(/^\uFEFF/, '')));
        const index: RenderIndex = { outline, byLine: new Map(), missingPosition: false };
        const resolveImage = (destination: string) =>
          resolveMarkdownImageUrl(document.baseURI, documentPath, destination);
        const sanitized = prepareNodeTree(root, index, resolveImage);
        phase = 'render';
        rendered.current = index;
        await mm.setData(sanitized);
        if (current && mmRef.current === mm &&
            (!hasFittedRef.current || fittedShapeRef.current !== shapeKey)) {
          hasFittedRef.current = true;
          fittedShapeRef.current = shapeKey;
          mm.fit().catch(() => {});
        }
      } catch {
        if (current && mmRef.current === mm) showFailure(phase);
      }
    };
    void draw();
    return () => {
      current = false;
      svg.removeEventListener('load', onImageLoad, true);
      if (imageFitTimer !== undefined) window.clearTimeout(imageFitTimer);
      rendered.current = null;
    };
  }, [documentPath, draft, outline, transformer, hasError, shapeKey]);

  // Sync visual selection highlight on rendered SVG nodes
  React.useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const applyHighlight = () => {
      const targetLine = selectedNode ? selectedNode.line : -1;
      const groups = svg.querySelectorAll('g.markmap-node');
      groups.forEach((g) => {
        const start = extractStartLine(g);
        g.classList.toggle('mm-node-selected', targetLine >= 0 && start === targetLine);
      });
    };
    applyHighlight();
    const timer = window.setTimeout(applyHighlight, 320);
    return () => window.clearTimeout(timer);
  }, [selectedNode?.id, selectedNode?.line, draft, themeTick]);

  const handleFit = () => {
    mmRef.current?.fit().catch(() => {});
  };

  // Both the inspector and the embedding panel can resize the canvas.
  // Coalesce resize bursts and re-fit when a hidden panel becomes visible.
  React.useEffect(() => {
    const svg = svgRef.current;
    if (!svg || hasError || typeof ResizeObserver === 'undefined') return;
    let timer: number | undefined;
    let width = svg.clientWidth;
    let height = svg.clientHeight;
    const observer = new ResizeObserver(() => {
      if (svg.clientWidth === width && svg.clientHeight === height) return;
      width = svg.clientWidth;
      height = svg.clientHeight;
      window.clearTimeout(timer);
      if (!width || !height) return;
      timer = window.setTimeout(() => {
        if (rendered.current) handleFit();
      }, 80);
    });
    observer.observe(svg);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
    };
  }, [hasError]);

  const handleZoom = (factor: number) => {
    mmRef.current?.rescale(factor).catch(() => {});
  };

  const handleReset = () => {
    const mm = mmRef.current;
    if (!mm) return;
    mm.fit().catch(() => {});
  };

  const commitCommand = (result: EditResult, focusTitle = false) => {
    if (!result.ok) {
      onEditRejected(result.error);
      return;
    }
    if (focusTitle) {
      pendingFocusInputRef.current = true;
      pendingFocusEndRef.current = false;
      setInspectorOpen(true);
    }
    setSelectedId(result.nodeId);
    onApplyEdit(result.text);
  };

  const changeTitle = (value: string | null) => {
    const next = value === selectedNode?.rawLabel ? null : value;
    pendingTitle.current = next;
    setTitleDraft(next);
    onTitleChange(next !== null || composing.current);
  };

  const commitRename = (): boolean => {
    if (composing.current) return false;
    const value = pendingTitle.current;
    if (value === null) return true;
    if (!selectedNode) return false;
    const res = renameNode(draft, selectedNode.id, value);
    if (!res.ok) {
      onEditRejected(res.error);
      // A synchronous focus() from blur can lose to the browser's next focus.
      if (refocusFrame.current !== null) cancelAnimationFrame(refocusFrame.current);
      refocusFrame.current = requestAnimationFrame(() => {
        refocusFrame.current = null;
        if (pendingTitle.current === value) titleInputRef.current?.focus();
      });
      return false;
    }
    changeTitle(null);
    setSelectedId(res.nodeId);
    onApplyEdit(res.text);
    return true;
  };

  const canEditStructure = (node: OutlineNode | null, direction?: -1 | 1) => {
    // Adding a root appends at EOF, with no existing branch in its span.
    if (!node && !outline.nodes.length) return !hasError;
    const index = rendered.current;
    if (!index || index.outline !== outline || index.missingPosition) return false;
    if (!node) return true;
    if (selectedId !== node.id) return false;

    let first = node.line;
    let last = node.endLine;
    if (direction) {
      // Match Core's neighbor order, including roots (parentId === null).
      // The swap rewrites both subtrees and the gap between them.
      const siblings = outline.nodes.filter((item) => item.parentId === node.parentId);
      const position = siblings.findIndex((item) => item.id === node.id);
      if (position < 0) return false;
      const other = siblings[position + direction];
      if (other) {
        first = Math.min(first, other.line);
        last = Math.max(last, other.endLine);
      }
    }
    // A Setext sibling can be inside this Core span but outside the
    // rendered branch. Inspect the whole map, including folded nodes.
    for (const [line, mapped] of index.byLine) {
      if (!mapped && line >= first && line <= last) return false;
    }
    return true;
  };

  const checkStructure = (node: OutlineNode | null, direction?: -1 | 1) => {
    if (canEditStructure(node, direction)) return true;
    onEditRejected('UNMAPPED_BRANCH');
    return false;
  };

  React.useImperativeHandle(editorRef, () => ({
    commitTitle: commitRename,
    selectNode: setSelectedId,
    canDelete: canEditStructure,
  }));

  const handleAddRoot = () => {
    if (!checkStructure(null)) return;
    commitCommand(addChild(draft, null, t('map.newRootDefault')), true);
  };

  const handleAddChild = () => {
    if (!selectedNode || !checkStructure(selectedNode)) return;
    commitCommand(addChild(draft, selectedNode.id, t('map.newChildDefault')), true);
  };

  const handleAddSibling = () => {
    if (!selectedNode || !checkStructure(selectedNode)) return;
    commitCommand(addSibling(draft, selectedNode.id, t('map.newSiblingDefault')), true);
  };

  const handleMove = (dir: -1 | 1) => {
    if (!selectedNode || !checkStructure(selectedNode, dir)) return;
    commitCommand(moveNode(draft, selectedNode.id, dir));
  };

  const handlePromote = () => {
    if (!selectedNode || !checkStructure(selectedNode)) return;
    commitCommand(promoteNode(draft, selectedNode.id));
  };

  const handleDemote = () => {
    if (!selectedNode || !checkStructure(selectedNode)) return;
    commitCommand(demoteNode(draft, selectedNode.id));
  };

  const handleToggleTask = () => {
    if (!selectedNode || selectedNode.task === null) return;
    commitCommand(setTask(draft, selectedNode.id, selectedNode.task !== 'done'));
  };

  const handleDelete = () => {
    if (!selectedNode) return;
    if (!canEditStructure(selectedNode)) return onEditRejected('UNSAFE_DELETE');
    const descendants = countDescendants(selectedNode);
    if (descendants > 0) {
      onRequestDeleteConfirm(selectedNode, descendants);
    } else {
      commitCommand(removeNode(draft, selectedNode.id));
    }
  };

  const handleQuoteToChat = () => {
    if (!selectedNode || !documentPath) return;
    return onQuoteToChat(buildNodeChatQuote(draft, selectedNode, documentPath, t));
  };

  const navigateSelection = (key: string) => {
    if (!selectedNode) return;
    let next: OutlineNode | null = null;
    if (key === 'ArrowLeft') {
      next = selectedNode.parentId
        ? outline.nodes.find((node) => node.id === selectedNode.parentId) ?? null
        : null;
    } else if (key === 'ArrowRight') {
      next = selectedNode.children[0] ?? null;
    } else {
      const siblings = outline.nodes.filter((node) => node.parentId === selectedNode.parentId);
      const position = siblings.findIndex((node) => node.id === selectedNode.id);
      next = siblings[position + (key === 'ArrowUp' ? -1 : 1)] ?? null;
    }
    if (next) focusNodeOnCanvas(next);
  };

  const beginDirectTyping = (character: string) => {
    // Typing over a selected topic replaces its whole label, then continues
    // as a normal title edit with the caret after the typed character.
    pendingTitle.current = character;
    setTitleDraft(character);
    onTitleChange(true);
    pendingFocusInputRef.current = true;
    pendingFocusEndRef.current = true;
    setInspectorOpen(true);
  };

  const handleStageKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const target = e.target as HTMLElement | null;
    if (target && target.closest('button, a, input, textarea, select, summary, [contenteditable="true"], [role="button"], [role="tab"]')) {
      return;
    }
    if (!selectedNode) return;

    const arrowKey = e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight';
    if (arrowKey && e.altKey && !e.ctrlKey && !e.metaKey) {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'ArrowUp') handleMove(-1);
      else if (e.key === 'ArrowDown') handleMove(1);
      else if (e.key === 'ArrowLeft') handlePromote();
      else handleDemote();
      return;
    }

    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.altKey) {
      e.preventDefault();
      e.stopPropagation();
      const rootCount = outline.nodes.filter((node) => node.parentId === null).length;
      if (selectedNode.parentId === null && rootCount === 1) handleAddChild();
      else handleAddSibling();
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;

    if (arrowKey) {
      e.preventDefault();
      e.stopPropagation();
      navigateSelection(e.key);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      focusTitleEditor(true);
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      if (e.shiftKey) handlePromote();
      else handleAddChild();
      return;
    }
    if (e.key === 'F2') {
      e.preventDefault();
      focusTitleEditor(false);
      return;
    }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      handleDelete();
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      setSelectedId(null);
      return;
    }
    if (e.key.length === 1) {
      e.preventDefault();
      e.stopPropagation();
      beginDirectTyping(e.key);
    }
  };

  const focusNodeOnCanvas = (node: OutlineNode) => {
    setSelectedId(node.id);
    requestAnimationFrame(focusStage);
    const svg = svgRef.current;
    const mm = mmRef.current;
    if (!svg || !mm) return;
    const groups = svg.querySelectorAll('g.markmap-node');
    for (const g of Array.from(groups)) {
      if (extractStartLine(g) === node.line) {
        const d3Node = (g as any).__data__?.data;
        if (d3Node && typeof mm.ensureVisible === 'function') {
          mm.ensureVisible(d3Node).catch(() => {});
        }
        break;
      }
    }
  };

  // Compute display depth for each outline node
  const depthMap = React.useMemo(() => {
    const map = new Map<string, number>();
    const byId = new Map<string, OutlineNode>();
    for (const n of outline.nodes) byId.set(n.id, n);
    const getDepth = (n: OutlineNode): number => {
      if (map.has(n.id)) return map.get(n.id)!;
      if (!n.parentId || !byId.has(n.parentId)) {
        map.set(n.id, 0);
        return 0;
      }
      const d = getDepth(byId.get(n.parentId)!) + 1;
      map.set(n.id, d);
      return d;
    };
    for (const n of outline.nodes) getDepth(n);
    return map;
  }, [outline.nodes]);

  const isEmpty = outline.nodes.length === 0 || hasError;

  return (
    <section
      className="mm-map-pane"
      ref={hostRef}
      aria-label={t('mode.mindmap')}
      onClickCapture={(e) => {
        // Blur commits valid input before a click. A rejected rename must
        // survive attempts to select a different node or hide the inspector.
        if (pendingTitle.current !== null && e.target !== titleInputRef.current) {
          e.preventDefault();
          e.stopPropagation();
          titleInputRef.current?.focus();
        }
      }}
    >
      <div
        ref={stageRef}
        className="mm-map-stage"
        tabIndex={0}
        role="group"
        aria-label={t('map.stageA11y')}
        onKeyDown={handleStageKeyDown}
      >
        <div className="mm-map-hud-top">
          <div className="mm-map-telemetry">
            <span>{t('map.stats', { count: outline.nodes.length })}</span>
            <span className="mm-sep">·</span>
            <span className="mm-map-telemetry-sel">
              {selectedNode
                ? t('map.selected', { label: selectedNode.label || '…' })
                : t('map.noneSelected')}
            </span>
          </div>

          <div className="mm-map-controls">
            <button
              type="button"
              className="mm-icon-btn"
              onClick={() => handleZoom(1.22)}
              disabled={isEmpty}
              title={t('map.zoomIn')}
              aria-label={t('map.zoomIn')}
            >
              <IconZoomIn size={16} />
            </button>
            <button
              type="button"
              className="mm-icon-btn"
              onClick={() => handleZoom(0.82)}
              disabled={isEmpty}
              title={t('map.zoomOut')}
              aria-label={t('map.zoomOut')}
            >
              <IconZoomOut size={16} />
            </button>
            <button
              type="button"
              className="mm-btn mm-btn-surface mm-btn-sm"
              onClick={handleFit}
              disabled={isEmpty}
              title={t('map.fit')}
              aria-label={t('map.fit')}
            >
              <IconFit size={15} />
              <span>{t('map.fit')}</span>
            </button>
            <button
              type="button"
              className="mm-btn mm-btn-ghost mm-btn-sm"
              onClick={handleReset}
              disabled={isEmpty}
              title={t('map.reset')}
            >
              {t('map.reset')}
            </button>
            {selectedNode && (
              <button
                type="button"
                className="mm-btn mm-btn-primary mm-btn-sm mm-quote-chat-btn"
                onClick={handleQuoteToChat}
                title={t(canQuote() ? 'chat.quoteButtonTitle' : 'chat.copyButtonTitle')}
              >
                <IconQuoteToChat size={15} />
                <span>{t(canQuote() ? 'chat.quoteButton' : 'chat.copyButton')}</span>
              </button>
            )}
            <button
              type="button"
              className={`mm-btn mm-btn-surface mm-btn-sm${inspectorOpen ? ' is-pressed' : ''}`}
              disabled={hasError}
              onClick={() => setInspectorOpen((v) => !v)}
              aria-expanded={inspectorOpen}
              title={t('map.toggleInspector')}
              aria-label={t('map.toggleInspector')}
            >
              <IconSidebarRight size={15} />
              <span>{t('map.toggleInspector')}</span>
            </button>
          </div>
        </div>

        <svg
          key={hasError ? 'failed' : 'map'}
          ref={svgRef}
          className={`mm-markmap-svg markmap${isEmpty ? ' is-hidden' : ''}`}
          aria-hidden={isEmpty}
          role="img"
          aria-label={t('mode.mindmap')}
        />

        {error ? (
          <div className="mm-map-empty">
            <div className="mm-map-empty-card" role="alert">
              <IconMindmap size={26} className="mm-empty-icon" />
              <h3>{t('map.errorTitle')}</h3>
              <p>{error === 'transform' ? t('map.transformError') : t('map.renderError')}</p>
              <button type="button" className="mm-btn mm-btn-primary" onClick={onEditSource}>
                {t('map.editSource')}
              </button>
            </div>
          </div>
        ) : isEmpty && (
          <div className="mm-map-empty">
            <div className="mm-map-empty-card">
              <IconMindmap size={26} className="mm-empty-icon" />
              <h3>{t('map.emptyTitle')}</h3>
              <p>{t('map.emptyDesc')}</p>
              <button type="button" className="mm-btn mm-btn-primary" onClick={handleAddRoot}>
                <IconAddChild size={16} />
                <span>{t('map.addFirstRoot')}</span>
              </button>
            </div>
          </div>
        )}

        {!hasError && (
          <div className="mm-map-hud-bottom">
            <span>{t('map.hint')}</span>
          </div>
        )}
      </div>

      {inspectorOpen && (!hasError || selectedNode) && (
        <aside className="mm-inspector" aria-label={t('map.inspectorTitle')}>
          <div className="mm-inspector-section">
            <div className="mm-inspector-head">
              <h3>{t('map.inspectorTitle')}</h3>
              <button
                type="button"
                className="mm-btn mm-btn-ghost mm-btn-xs"
                onClick={handleAddRoot}
                disabled={hasError}
                title={t('map.addRoot')}
              >
                + {t('map.addRoot')}
              </button>
            </div>

            {selectedNode ? (
              <div className="mm-node-editor">
                <div className="mm-node-meta">
                  <span className="mm-kind-badge">
                    {selectedNode.kind === 'heading'
                      ? t('map.nodeKindHeading', { level: selectedNode.level })
                      : t('map.nodeKindList', { level: selectedNode.level })}
                  </span>
                  <span className="mm-line-badge">
                    {t('map.nodeLine', { line: selectedNode.line + 1 })}
                  </span>
                </div>

                <label className="mm-field-label" htmlFor="mm-node-title-input">
                  {t('map.nodeTitleLabel')}
                </label>
                <input
                  id="mm-node-title-input"
                  ref={titleInputRef}
                  type="text"
                  className="mm-input"
                  value={titleDraft ?? selectedNode.rawLabel}
                  placeholder={t('map.nodeTitlePlaceholder')}
                  onChange={(e) => changeTitle(e.target.value)}
                  onCompositionStart={() => {
                    composing.current = true;
                    onTitleChange(true);
                  }}
                  onCompositionEnd={(e) => {
                    composing.current = false;
                    changeTitle(e.currentTarget.value);
                  }}
                  onBlur={commitRename}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (commitRename()) {
                        e.currentTarget.blur();
                        // Finish editing -> focus the map: Enter re-edits at
                        // the end; Ctrl+Enter adds a sibling and Tab a child.
                        requestAnimationFrame(focusStage);
                      }
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      changeTitle(null);
                      e.currentTarget.blur();
                      requestAnimationFrame(focusStage);
                    }
                  }}
                />

                {!hasError && selectedNode.task !== null && (
                  <label className="mm-task-toggle">
                    <input
                      type="checkbox"
                      checked={selectedNode.task === 'done'}
                      onChange={handleToggleTask}
                    />
                    <span>{t('map.taskDone')}</span>
                  </label>
                )}

                {!hasError && <div className="mm-node-actions-grid">
                  <button type="button" className="mm-action-tile" onClick={handleAddChild}>
                    <IconAddChild size={15} />
                    <span>{t('map.addChild')}</span>
                  </button>
                  <button type="button" className="mm-action-tile" onClick={handleAddSibling}>
                    <IconAddSibling size={15} />
                    <span>{t('map.addSibling')}</span>
                  </button>
                  <button type="button" className="mm-action-tile" onClick={() => handleMove(-1)}>
                    <IconArrowUp size={15} />
                    <span>{t('map.moveUp')}</span>
                  </button>
                  <button type="button" className="mm-action-tile" onClick={() => handleMove(1)}>
                    <IconArrowDown size={15} />
                    <span>{t('map.moveDown')}</span>
                  </button>
                  <button type="button" className="mm-action-tile" onClick={handlePromote}>
                    <IconPromote size={15} />
                    <span>{t('map.promote')}</span>
                  </button>
                  <button type="button" className="mm-action-tile" onClick={handleDemote}>
                    <IconDemote size={15} />
                    <span>{t('map.demote')}</span>
                  </button>
                </div>}

                {!hasError && <button
                  type="button"
                  className="mm-btn mm-btn-danger-ghost mm-btn-full"
                  onClick={handleDelete}
                >
                  <IconTrash size={15} />
                  <span>{t('map.delete')}</span>
                </button>}
              </div>
            ) : (
              <div className="mm-inspector-empty">
                <p>{t('map.selectPrompt')}</p>
              </div>
            )}

            {!hasError && (
              <div
                className="mm-inspector-shortcuts"
                role="note"
                aria-label={t('map.shortcutsTitle')}
              >
                <span className="mm-inspector-shortcuts-title">{t('map.shortcutsTitle')}</span>
                <span>{t('map.shortcutsNav')}</span>
                <span>{t('map.shortcutsEdit')}</span>
              </div>
            )}
          </div>

          {!hasError && <div className="mm-outline-section">
            <div className="mm-inspector-head">
              <h3>{t('map.outlineTitle')}</h3>
              <span className="mm-outline-count">{outline.nodes.length}</span>
            </div>

            <div className="mm-outline-list" role="tree" aria-label={t('map.outlineTitle')}>
              {outline.nodes.map((node) => {
                const depth = Math.min(depthMap.get(node.id) ?? 0, 6);
                const isSelected = node.id === selectedId;
                return (
                  <button
                    key={node.id}
                    type="button"
                    role="treeitem"
                    aria-selected={isSelected}
                    className={`mm-outline-item${isSelected ? ' is-selected' : ''}`}
                    style={{ paddingLeft: `${10 + depth * 14}px` }}
                    onClick={() => focusNodeOnCanvas(node)}
                    title={node.label}
                  >
                    <span className="mm-outline-marker">
                      {node.kind === 'heading'
                        ? `H${node.level}`
                        : node.task === 'done'
                          ? '☑'
                          : node.task === 'todo'
                            ? '☐'
                            : '•'}
                    </span>
                    <span className="mm-outline-label">{node.label || '—'}</span>
                  </button>
                );
              })}
            </div>
          </div>}
        </aside>
      )}
    </section>
  );
}
