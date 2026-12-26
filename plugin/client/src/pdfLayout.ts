import { type Bookmark, type Box, type PdfImage, type VectorMap, number as n } from './pdf';
import { localImage } from './bridge';
import { localArtwork } from './pdfArtwork';
import { circle, pathData, rect, rgb } from './pdfPaths';

interface Scene {
  group: SVGGElement;
  frame: SVGSVGElement;
  width: number;
  height: number;
}

function drawPaths(root: SVGSVGElement, out: string[]) {
  for (const link of root.querySelectorAll<SVGPathElement>('path.markmap-link')) {
    const style = getComputedStyle(link);
    const path = pathData(link.getAttribute('d')!, link.getScreenCTM()!);
    out.push(`${rgb(style.stroke)} RG ${n(parseFloat(style.strokeWidth))} w ${path} S`);
  }
  for (const line of root.querySelectorAll<SVGLineElement>('.markmap-node > line')) {
    const { x, y, right } = line.getBoundingClientRect();
    const style = getComputedStyle(line);
    out.push(`${rgb(style.stroke)} RG ${n(parseFloat(style.strokeWidth))} w ${n(x)} ${n(y)} m ${n(right)} ${n(y)} l S`);
  }
  for (const dot of root.querySelectorAll<SVGCircleElement>('.markmap-node > circle')) {
    const { x, y, width, height } = dot.getBoundingClientRect();
    const style = getComputedStyle(dot);
    out.push(`${rgb(style.stroke)} RG ${n(parseFloat(style.strokeWidth))} w ${rgb(style.fill)} rg ` +
      circle(x + width / 2, y + height / 2, width / 2) + ' B');
  }
  // The checkbox plugin renders its check marks as inline SVG paths.
  for (const icon of root.querySelectorAll<SVGPathElement>('.markmap-foreign svg path')) {
    const style = getComputedStyle(icon);
    const path = pathData(icon.getAttribute('d')!, icon.getScreenCTM()!);
    out.push(`${rgb(style.fill)} rg ${path} ${style.fillRule === 'evenodd' ? 'f*' : 'f'}`);
  }
}

function labelDecorations(node: Element, paths: string[]) {
  for (const element of node.querySelectorAll('code, mark, th, td')) {
    const style = getComputedStyle(element);
    for (const box of element.getClientRects()) {
      if (element.matches('th, td')) {
        paths.push(`${rgb(style.borderColor)} RG 0.75 w ${rect(box)} S`);
      } else {
        paths.push(`${rgb(style.backgroundColor)} rg ${rect(box)} f`);
      }
    }
  }
}

// Browser text ranges include the exact wrap positions for CJK, Latin
// words, nested emphasis, inline code and text interrupted by images.
function labelText(element: Element, map: VectorMap) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let current = walker.nextNode(); current; current = walker.nextNode()) {
    const raw = current.nodeValue;
    const parent = current.parentElement;
    if (!raw || !(parent instanceof HTMLElement) || parent.closest('style, script')) continue;
    const style = getComputedStyle(parent);
    const size = parseFloat(style.fontSize);
    const color = rgb(style.color);
    const bold = parseFloat(style.fontWeight) >= 600;
    const italic = style.fontStyle === 'italic';
    const strike = !!parent.closest('del, s');
    function emit(value: string, box: Box) {
      if (!box.width || !box.height) return;
      const text = style.whiteSpace.startsWith('pre') ? value.replace(/\r?\n/g, '') : value.replace(/[ \n\r\t]+/g, ' ');
      if (!text) return;
      const { x, y, width, height } = box;
      map.labels.push({ text, x, y, width, height, size, color, bold, italic });
      if (strike) {
        map.paths.push(`${color} RG 0.8 w ${n(x)} ${n(y + height/2)} m ${n(x+width)} ${n(y + height/2)} l S`);
      }
    }

    range.selectNodeContents(current);
    const lines = range.getClientRects();
    if (lines.length < 2) {
      if (lines.length) emit(raw, lines[0]);
      continue;
    }
    // Only wrapped runs need character-level measurement. Group neighboring
    // characters back into a single selectable PDF string for each line.
    let line: Box | undefined;
    let text = '';
    let offset = 0;
    for (const ch of raw) {
      range.setStart(current, offset);
      offset += ch.length;
      range.setEnd(current, offset);
      const { x, y, width, height } = range.getBoundingClientRect();
      if (!height || ch === '\n' || ch === '\r') continue;
      if (!line || Math.abs(line.y - y) > 1) {
        if (line) emit(text, line);
        line = { x, y, width, height };
        text = '';
      }
      const right = Math.max(line.x + line.width, x + width);
      line.x = Math.min(x, line.x);
      line.width = right - line.x;
      text += ch;
    }
    if (line) emit(text, line);
  }
}

function collectNodes(frame: SVGSVGElement, map: VectorMap) {
  const nodes = Array.from(frame.querySelectorAll<SVGGElement>('g.markmap-node'));
  // D3 paints children first. Restore document order for PDF readers, text
  // selection and the navigation tree, including after a branch is moved.
  const order = (node: SVGGElement) => Number(node.dataset.path?.split('.').at(-1));
  nodes.sort((a, b) => order(a) - order(b));
  const byPath = new Map<string, Bookmark[]>();
  for (const group of nodes) {
    const node = group.querySelector('foreignObject');
    if (!node) continue;
    labelDecorations(node, map.paths);
    labelText(node, map);
    const title = (node.textContent?.trim() || node.querySelector('img')?.alt || '').replace(/\s+/g, ' ');
    const path = group.dataset.path!;
    const list = byPath.get(path.split('.').slice(0, -1).join('.')) ?? map.bookmarks;
    if (title) {
      const { x, y } = node.getBoundingClientRect();
      const item: Bookmark = { x, y, title: Array.from(title).slice(0, 120).join(''), children: [] };
      list.push(item);
      byPath.set(path, item.children);
    } else byPath.set(path, list);
  }
}

function readImage(img: HTMLImageElement): ImageData | null {
  if (!img.naturalWidth || !img.width || !img.height) return null;
  const canvas = document.createElement('canvas');
  try {
    // Do not downsample small attachments merely because the map is zoomed
    // out. Draw onto transparency and preserve the original aspect ratio.
    const factor = Math.min(2048 / Math.max(img.naturalWidth, img.naturalHeight),
      Math.max(1, img.width * 4 / img.naturalWidth));
    canvas.width = Math.max(1, Math.round(img.naturalWidth * factor));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * factor));
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return ctx.getImageData(0, 0, canvas.width, canvas.height);
  } catch {
    return null; // Never bypass the browser's cross-origin pixel restrictions.
  } finally {
    canvas.width = 0;
  }
}

export async function measureMap({ frame, group, width, height }: Scene) {
  const map: VectorMap = { width, height, paths: [], labels: [], images: [], bookmarks: [] };
  const originals = group.querySelectorAll('img');
  const images = new Map<HTMLImageElement, PdfImage['data']>();
  const decoded = new Map<string, Promise<PdfImage['data'] | null>>();
  const attachments = await Promise.all(Array.from(originals, img => {
    const key = localImage(img)?.source || img.currentSrc || img.src;
    if (!decoded.has(key)) decoded.set(key, localArtwork(img).then(art => art ?? readImage(img)));
    return decoded.get(key);
  }));
  let omitted = 0;
  frame.querySelectorAll('img').forEach((placeholder, i) => {
    const img = originals[i], data = attachments[i];
    if (!data) {
      placeholder.replaceWith(img.alt || '[…]');
      omitted++;
      return;
    }
    placeholder.removeAttribute('src');
    placeholder.alt = '';
    placeholder.style.width = img.offsetWidth + 'px';
    placeholder.style.height = img.offsetHeight + 'px';
    images.set(placeholder, data);
  });

  // Measure an unzoomed copy under the requested theme. It is hidden,
  // noninteractive and removed synchronously before the next paint.
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'display:block;position:fixed;top:0;left:0;opacity:0;pointer-events:none;container-type:normal;' +
    `width:${width}px;height:${height}px`;
  document.body.append(frame);
  try {
    const bg = rgb(getComputedStyle(frame).backgroundColor);
    map.paths.push(`${bg} rg 0 0 ${width} ${height} re f`);
    drawPaths(frame, map.paths);
    collectNodes(frame, map);
    for (const [img, data] of images) {
      const box = img.getBoundingClientRect();
      const scale = Math.min((box.width - 2) / data.width, (box.height - 2) / data.height);
      const w = data.width * scale, h = data.height * scale;
      map.images.push({ data, x: box.x + (box.width - w) / 2, y: box.y + (box.height - h) / 2, width: w, height: h });
    }
  } finally {
    frame.remove();
  }
  return { map, omitted };
}
