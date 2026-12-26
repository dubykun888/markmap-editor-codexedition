import { isApp } from './bridge';
import { api } from './api';
import { vectorPdf } from './pdf';
import { measureMap } from './pdfLayout';
import styles from './styles.css';

export type ExportTheme = 'auto' | 'light' | 'dark';
export type ExportFormat = 'png' | 'pdf';

const SVG = 'http://www.w3.org/2000/svg';
const delay = (ms: number) => new Promise<void>(resolve => window.setTimeout(resolve, ms));

// SVG images loaded into a canvas cannot fetch external resources. Embed
// the already displayed pixels, without making another request or changing
// the live DOM. Unreadable (e.g. cross-origin) images keep their alt text.
function embedImages(source: SVGGElement, copy: SVGGElement) {
  const images = source.querySelectorAll('img');
  let omitted = 0;
  copy.querySelectorAll('img').forEach((target, index) => {
    const img = images[index];
    const canvas = document.createElement('canvas');
    try {
      if (!img.naturalWidth || !img.width || !img.height) throw new Error('Image unavailable');
      canvas.width = Math.min(img.width * 2, 1024);
      canvas.height = Math.min(img.height * 2, 1024);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas unavailable');
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      target.src = canvas.toDataURL('image/png');
      target.style.width = img.offsetWidth + 'px';
      target.style.height = img.offsetHeight + 'px';
    } catch {
      target.replaceWith(img.alt || '[…]');
      omitted++;
    } finally {
      canvas.width = 0;
    }
  });
  return omitted;
}

async function snapshot(svg: SVGSVGElement, theme: ExportTheme) {
  // Allow pending image decodes, the Markmap resize observer (100 ms) and
  // any active 260 ms fold/layout animation to finish before reading bounds.
  const deadline = performance.now() + 4000;
  while (performance.now() < deadline && Array.from(svg.querySelectorAll('img')).some(
    img => !img.complete || img.src.startsWith('markmap-local:')
  )) await delay(75);
  await delay(400);
  const group = svg.querySelector<SVGGElement>(':scope > g');
  if (!group || !svg.isConnected) throw new Error('Map unavailable');
  // getBBox is in map coordinates, independent of pan, zoom and panel size.
  const box = group.getBBox();
  const padding = 32;
  const width = Math.ceil(box.width) + 2 * padding;
  const height = Math.ceil(box.height) + 2 * padding;
  if (!box.width || !box.height) throw new RangeError('Map size');

  // Import into an inert document so copying an img cannot start a fetch.
  const inert = document.implementation.createHTMLDocument();
  const copy = inert.importNode(group, true);
  copy.removeAttribute('transform');
  copy.classList.add('markmap');
  copy.querySelectorAll('.mm-node-selected').forEach(node => node.classList.remove('mm-node-selected'));
  copy.querySelectorAll('.markmap-highlight').forEach(node => node.remove());
  copy.querySelectorAll('.mm-node-match').forEach(node => node.classList.remove('mm-node-match'));
  const frame = inert.createElementNS(SVG, 'svg');
  frame.classList.add('mm-studio', 'mm-map-pane');
  if (svg.closest('.is-aligned')) frame.classList.add('is-aligned');
  frame.dataset.mmTheme = theme === 'auto' ? document.documentElement.dataset.mmTheme : theme;
  frame.setAttribute('viewBox', [box.x - padding, box.y - padding, width, height].join(' '));
  frame.append(copy);
  return { frame, group, copy, width, height };
}

async function renderPng({ frame, group, copy, width, height }: Awaited<ReturnType<typeof snapshot>>) {
  const scale = Math.min(2, 12_000 / Math.max(width, height), Math.sqrt(16_000_000 / (width * height)));
  if (!(scale >= 0.15)) throw new RangeError('Map size');
  const omitted = embedImages(group, copy);
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(width * scale);
  canvas.height = Math.round(height * scale);
  frame.style.cssText = 'display:block;container-type:normal;width:' + canvas.width + 'px;height:' + canvas.height + 'px';
  const sheet = frame.ownerDocument.createElementNS(SVG, 'style');
  sheet.textContent = styles;
  frame.append(sheet, copy);
  const bitmap = new Image();
  bitmap.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(frame));
  await bitmap.decode();
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('Canvas unavailable');
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  try {
    return { file: await png(canvas), omitted, missing: 0 };
  } finally {
    canvas.width = 0;
  }
}

function png(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('PNG encoding failed')), 'image/png');
  });
}

function base64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export async function exportMap(svg: SVGSVGElement, path: string, format: ExportFormat, theme: ExportTheme) {
  const scene = await snapshot(svg, theme);
  const { file, omitted, missing } = format === 'pdf' ? await renderPdf(scene) : await renderPng(scene);
  if (isApp) {
    if (file.size > 16 * 1024 * 1024) throw new RangeError('File size');
    const saved = await api.exportMap({ path, format, data: await base64(file) });
    return { path: saved.path, omitted, missing };
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = (path.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, '') || 'markmap') + '.' + format;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30_000);
  return { path: null, omitted, missing };
}

async function renderPdf(scene: Awaited<ReturnType<typeof snapshot>>) {
  const { map, omitted } = await measureMap(scene);
  return { ...await vectorPdf(map, api.pdfFont), omitted };
}
