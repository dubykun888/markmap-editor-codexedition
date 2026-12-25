import type { IPureNode } from 'markmap-common';
import type { Markmap } from 'markmap-view';

// The actual transform is a D3 ZoomTransform. Keep the original object so
// zoom.transform can restore both the canvas and D3's next pan/zoom gesture.
export interface MapView {
  transform?: { x: number; y: number; k: number };
  tree?: IPureNode;
}

// Markmap rebuilds its tree on every source edit. Line numbers and generated
// ids shift when inserting a sibling, so match unchanged branches by label
// within their parent. Do not transfer a fold to an ambiguous duplicate.
export function keepFolds(previous: IPureNode, next: IPureNode): void {
  if (!previous.children.length || !next.children.length) return;
  // A newly inserted or demoted child should be visible immediately. Other
  // branches retain their collapsed state even if their line numbers move.
  if (previous.payload?.fold !== undefined && previous.content === next.content &&
      next.children.length <= previous.children.length) {
    next.payload = { ...next.payload, fold: previous.payload.fold };
  }
  const unique = (children: IPureNode[]) => {
    const result = new Map<string, IPureNode | null>();
    for (const child of children) {
      if (!child.children.length) continue;
      const key = child.content;
      result.set(key, result.has(key) ? null : child);
    }
    return result;
  };
  const old = unique(previous.children);
  for (const [label, branch] of unique(next.children)) {
    const match = old.get(label);
    if (match && branch) keepFolds(match, branch);
  }
}

// One initial fit per document. Allow first-load images to settle, but once
// the user interacts or edits, only explicit toolbar commands move the view.
export function fitOnOpen(mm: Markmap, svg: SVGSVGElement, host: HTMLElement) {
  let timer: number | undefined;
  let observer: ResizeObserver | undefined;
  let fitting: Promise<void> | undefined;
  let stopped = false;

  function fit() {
    if (stopped || !svg.clientWidth || !svg.clientHeight) return;
    observer?.disconnect();
    const active = mm.fit().catch(() => {});
    fitting = active;
    void active.then(() => {
      if (active === fitting) fitting = undefined;
    });
  }

  function imageLoaded(event: Event) {
    if ((event.target as Element)?.tagName?.toLowerCase() !== 'img') return;
    // Markmap waits 100 ms before measuring resized foreignObjects.
    window.clearTimeout(timer);
    timer = window.setTimeout(fit, 240);
  }

  const events = ['pointerdown', 'wheel', 'keydown', 'click'];
  function stop() {
    if (stopped) return;
    stopped = true;
    if (fitting) mm.svg.interrupt();
    observer?.disconnect();
    window.clearTimeout(timer);
    svg.removeEventListener('load', imageLoaded, true);
    for (const event of events) host.removeEventListener(event, stop, true);
  }

  for (const event of events) host.addEventListener(event, stop, true);
  svg.addEventListener('load', imageLoaded, true);
  if (svg.clientWidth && svg.clientHeight) {
    fit();
  } else if (typeof ResizeObserver !== 'undefined') {
    // Some desktop tabs first render at zero size. Do not fit again on
    // inspector open/close, a title wrapping, or a panel resize.
    observer = new ResizeObserver(fit);
    observer.observe(svg);
  }
  return stop;
}
