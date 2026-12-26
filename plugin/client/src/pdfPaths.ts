import svgpath from 'svgpath';
import { number as n, type Box } from './pdf';

// Convert CSS colors to device RGB using the browser's parser. Some theme
// variables resolve to CSS Color 4 values rather than rgb() or hex.
let pixel: CanvasRenderingContext2D | null | undefined;
const colors = new Map<string, string>();
export function rgb(color: string): string {
  const cached = colors.get(color);
  if (cached) return cached;
  if (!pixel) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    pixel = canvas.getContext('2d', { willReadFrequently: true });
    if (!pixel) throw new Error('Colors unavailable');
  }
  pixel.clearRect(0, 0, 1, 1);
  pixel.fillStyle = color;
  pixel.fillRect(0, 0, 1, 1);
  const [r, g, b] = pixel.getImageData(0, 0, 1, 1).data;
  const value = [r, g, b].map(c => n(c / 255)).join(' ');
  if (colors.size < 256) colors.set(color, value);
  return value;
}

export function rect({ x, y, width, height }: Box) {
  return `${n(x)} ${n(y)} ${n(width)} ${n(height)} re`;
}

export function circle(x: number, y: number, r: number) {
  const k = r * 0.55228475;
  return [
    `${n(x + r)} ${n(y)} m`,
    `${n(x + r)} ${n(y + k)} ${n(x + k)} ${n(y + r)} ${n(x)} ${n(y + r)} c`,
    `${n(x - k)} ${n(y + r)} ${n(x - r)} ${n(y + k)} ${n(x - r)} ${n(y)} c`,
    `${n(x - r)} ${n(y - k)} ${n(x - k)} ${n(y - r)} ${n(x)} ${n(y - r)} c`,
    `${n(x + k)} ${n(y - r)} ${n(x + r)} ${n(y - k)} ${n(x + r)} ${n(y)} c h`,
  ].join(' ');
}

// Serialize only parsed numeric coordinates. SVG path strings (including
// user-authored ones) must never be passed directly to a PDF content stream.
export function pathData(d: string, matrix: DOMMatrix) {
  const { a, b, c, d: sy, e, f } = matrix;
  const path: string[] = [];
  svgpath(d).abs().unshort().unarc().matrix([a, b, c, sy, e, f]).iterate((segment, _, x, y) => {
    const [cmd, x1, y1, x2, y2, x3, y3] = segment;
    if (cmd === 'M' || cmd === 'L') path.push(`${n(x1)} ${n(y1)} ${cmd.toLowerCase()}`);
    else if (cmd === 'H') path.push(`${n(x1)} ${n(y)} l`);
    else if (cmd === 'V') path.push(`${n(x)} ${n(x1)} l`);
    else if (cmd === 'C') path.push(`${[x1, y1, x2, y2, x3, y3].map(n).join(' ')} c`);
    else if (cmd === 'Q') {
      path.push(`${[(x + 2*x1) / 3, (y + 2*y1) / 3, (x2 + 2*x1) / 3, (y2 + 2*y1) / 3, x2, y2].map(n).join(' ')} c`);
    } else if (cmd === 'Z' || cmd === 'z') path.push('h');
    else throw new Error('Unsupported curve');
  });
  return path.join(' ');
}
