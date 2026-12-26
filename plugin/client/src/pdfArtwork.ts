import { isApp, localImage } from './bridge';
import { type Artwork, type Box, number as n } from './pdf';
import { circle, pathData, rect, rgb } from './pdfPaths';

const limit = 512 * 1024;

// Only reuse an existing panel blob or the editor's exact local file route.
// Never fetch a remote image, follow a redirect or load resources from an SVG.
export async function localArtwork(img: HTMLImageElement): Promise<Artwork | null> {
  if (!img.naturalWidth || !img.naturalHeight) return null;
  try {
    let blob = localImage(img)?.blob;
    if (!blob && !isApp) {
      const url = new URL(img.currentSrc || img.src);
      const local = new URL('api/file', document.baseURI);
      if (url.origin !== local.origin || url.pathname !== local.pathname ||
          !url.searchParams.get('path')?.toLowerCase().endsWith('.svg')) return null;
      const response = await fetch(url, { mode: 'same-origin', redirect: 'error', signal: AbortSignal.timeout(2500) });
      if (!response.ok) return null;
      blob = await response.blob();
    }
    if (!blob || !blob.type.startsWith('image/svg+xml') || blob.size > limit) return null;
    const art = parseArtwork(await blob.text());
    if (Math.abs(art.width / art.height * img.naturalHeight / img.naturalWidth - 1) > 0.01) return null;
    return art;
  } catch {
    // Advanced effects, other SVG dialects, or a failed local read: use the
    // already decoded image. The mind map itself always stays vector.
    return null;
  }
}

function check(ok: unknown): asserts ok {
  if (!ok) throw new Error('Use rendered image');
}

function num(value: string | null, fallback = 0) {
  if (value === null) return fallback;
  const parsed = Number(value.replace(/px$/, ''));
  check(Number.isFinite(parsed) && Math.abs(parsed) <= 1e7);
  return parsed;
}

function list(value: string) {
  return value.trim().split(/[\s,]+/).map(item => num(item));
}

function color(value: string) {
  check(/^(?:#[\da-f]{3}|#[\da-f]{6}|[a-z]+|rgb\([\d.,%\s]+\))$/i.test(value) &&
    CSS.supports('color', value) && !/^(currentcolor|transparent|inherit|initial|unset)$/i.test(value));
  return rgb(value);
}

function rectangle(box: Box, radius: number) {
  const { x, y, width, height } = box;
  const r = Math.min(radius, width / 2, height / 2);
  if (!r) return rect(box);
  const right = x + width, bottom = y + height;
  const corner = `a${r} ${r} 0 0 1 `;
  return pathData(`M${x + r} ${y} H${right - r} ${corner}${r} ${r} V${bottom - r} ${corner}-${r} ${r} ` +
    `H${x + r} ${corner}-${r} -${r} V${y + r} ${corner}${r} -${r} Z`, new DOMMatrix());
}

// SVG is parsed in an inert XML document. Never append its nodes, serialize
// raw markup into PDF syntax or run CSS. Conservative limits keep patterns
// bounded. Unsupported art falls back as a whole, not as a partial drawing.
function parseArtwork(source: string): Artwork {
  check(!/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(source));
  const doc = new DOMParser().parseFromString(source, 'image/svg+xml');
  const root = doc.documentElement;
  check(root.localName === 'svg' && root.namespaceURI === 'http://www.w3.org/2000/svg');
  const elements = root.querySelectorAll('*');
  check(elements.length < 2500);
  for (const el of [root, ...elements]) {
    check(el.namespaceURI === root.namespaceURI && /^(svg|title|desc|defs|linearGradient|stop|pattern|g|circle|rect|line|polyline|polygon|path|text)$/.test(el.localName));
    for (const attribute of el.attributes) {
      check(!/^(?:on|style$|class$|href$|filter$|mask$|clip-path$|visibility$|display$|vector-effect$|marker-|paint-order$)/i.test(attribute.localName));
    }
  }
  const view = root.getAttribute('viewBox');
  const [ox, oy, width, height] = view ? list(view) : [0, 0, num(root.getAttribute('width')), num(root.getAttribute('height'))];
  check(width > 0 && height > 0);
  const art: Artwork = { width, height, commands: [], opacity: [], gradients: [] };
  const emit = (value: string) => art.commands.push(value);
  emit(`1 0 0 1 ${n(-ox)} ${n(-oy)} cm`);

  const alpha = (a: number) => {
    check(a >= 0 && a <= 1);
    if (a === 1) return '';
    let i = art.opacity.indexOf(a);
    if (i < 0) i = art.opacity.push(a) - 1;
    return `/A${i} gs `;
  };

  const fillRect = (ref: string, path: string, box: Box) => {
    const id = /^url\(#([\w.-]+)\)$/.exec(ref)?.[1];
    const def = id && doc.getElementById(id);
    check(def);
    const { x, y, width: w, height: h } = box;
    emit(`${path} W n`);
    if (def.localName === 'linearGradient') {
      check(!def.hasAttribute('gradientTransform') && !def.hasAttribute('gradientUnits') && def.children.length === 2);
      const [a, b] = def.children;
      check(a.localName === 'stop' && b.localName === 'stop' && !a.hasAttribute('stop-opacity') && !b.hasAttribute('stop-opacity'));
      const fraction = (value: string | null, fallback = 0) =>
        value?.endsWith('%') ? num(value.slice(0, -1)) / 100 : num(value, fallback);
      check(fraction(a.getAttribute('offset')) === 0 && fraction(b.getAttribute('offset')) === 1);
      const coords = ['x1', 'y1', 'x2', 'y2'].map(k => fraction(def.getAttribute(k), k === 'x2' ? 1 : 0));
      const from = color(a.getAttribute('stop-color') || 'black'), to = color(b.getAttribute('stop-color') || 'black');
      const index = art.gradients.push({ coords, from, to }) - 1;
      emit(`${n(w)} 0 0 ${n(h)} ${n(x)} ${n(y)} cm /G${index} sh`);
    } else {
      check(def.localName === 'pattern' && def.getAttribute('patternUnits') === 'userSpaceOnUse' &&
        !def.hasAttribute('patternTransform') && def.children.length === 1);
      const dot = def.children[0];
      check(dot.localName === 'circle' && !dot.hasAttribute('transform') && !dot.hasAttribute('stroke'));
      const dx = num(def.getAttribute('width')), dy = num(def.getAttribute('height'));
      const cols = Math.ceil(w / dx) + 2, rows = Math.ceil(h / dy) + 2;
      check(dx > 0 && dy > 0 && cols * rows <= 1500);
      const x0 = Math.floor(x / dx) * dx + num(dot.getAttribute('cx')) - dx;
      const y0 = Math.floor(y / dy) * dy + num(dot.getAttribute('cy')) - dy;
      const r = num(dot.getAttribute('r'));
      emit(`${color(dot.getAttribute('fill') || 'black')} rg`);
      for (let j = 0; j < rows; j++) {
        for (let i = 0; i < cols; i++) emit(circle(x0 + i * dx, y0 + j * dy, r));
      }
      emit('f');
    }
  };

  const ctx = document.createElement('canvas').getContext('2d');
  function draw(el: Element, depth = 0) {
    check(depth < 48 && art.commands.length < 12000);
    const tag = el.localName;
    if (tag === 'title' || tag === 'desc' || tag === 'defs') return;
    const attr = (name: string) => el.getAttribute(name);
    const inherited = (name: string, fallback: string) => el.closest(`[${name}]`)?.getAttribute(name) ?? fallback;
    const coord = (name: string) => num(attr(name));
    emit('q');
    if (attr('transform')) {
      const m = (el as SVGGraphicsElement).transform.baseVal.consolidate()?.matrix;
      check(m);
      emit([m.a, m.b, m.c, m.d, m.e, m.f].map(n).join(' ') + ' cm');
    }
    if (tag === 'g' || el === root) {
      check(!attr('opacity'));
      for (const child of el.children) draw(child, depth + 1);
      emit('Q');
      return;
    }
    const x = coord('x'), y = coord('y');
    const fill = inherited('fill', 'black'), stroke = inherited('stroke', 'none');
    const opacity = num(attr('opacity'), 1);
    const fillAlpha = alpha(opacity * num(inherited('fill-opacity', '1')));
    if (tag === 'text') {
      check(ctx && !el.children.length && stroke === 'none' && !attr('dx') && !attr('dy'));
      const text = (el.textContent || '').trim().replace(/\s+/g, ' ');
      const size = num(inherited('font-size', '16'));
      check(size > 0);
      const weight = inherited('font-weight', '400');
      const bold = weight === 'bold' || Number(weight) >= 600;
      ctx.font = `${bold ? 'bold ' : ''}${size}px ${inherited('font-family', 'sans-serif')}`;
      const width = ctx.measureText(text).width + num(inherited('letter-spacing', '0')) * text.length;
      const anchor = inherited('text-anchor', 'start');
      const left = x - (anchor === 'middle' ? width / 2 : anchor === 'end' ? width : 0);
      if (fillAlpha) emit(fillAlpha);
      if (text && fill !== 'none') art.commands.push({ text, x: left, y: y - size * 0.88, width, height: size,
        size, bold, italic: inherited('font-style', '') === 'italic', color: color(fill) });
      emit('Q');
      return;
    }
    let path: string;
    let box: Box | undefined;
    if (tag === 'circle') path = circle(coord('cx'), coord('cy'), coord('r'));
    else if (tag === 'rect') {
      box = { x, y, width: coord('width'), height: coord('height') };
      const r = coord('rx') || coord('ry');
      check(!coord('ry') || coord('ry') === r);
      path = rectangle(box, r);
    } else if (tag === 'line') {
      path = `${n(coord('x1'))} ${n(coord('y1'))} m ${n(coord('x2'))} ${n(coord('y2'))} l`;
    } else if (tag === 'polygon' || tag === 'polyline' || tag === 'path') {
      const d = tag === 'path' ? attr('d') : 'M' + attr('points') + (tag === 'polygon' ? 'Z' : '');
      check(d && d.length <= 64_000);
      path = pathData(d, new DOMMatrix());
      check(path);
    } else throw new Error('Unsupported SVG feature');
    if (fill !== 'none' && tag !== 'line') {
      emit('q ' + fillAlpha);
      if (box && fill.startsWith('url(')) fillRect(fill, path, box);
      else emit(`${color(fill)} rg ${path} ${inherited('fill-rule', '') === 'evenodd' ? 'f*' : 'f'}`);
      emit('Q');
    }
    if (stroke !== 'none') {
      const cap = ['butt', 'round', 'square'].indexOf(inherited('stroke-linecap', 'butt'));
      const join = ['miter', 'round', 'bevel'].indexOf(inherited('stroke-linejoin', 'miter'));
      check(cap >= 0 && join >= 0);
      const dash = inherited('stroke-dasharray', 'none');
      if (dash !== 'none') emit(`[${list(dash).map(n).join(' ')}] ${n(coord('stroke-dashoffset'))} d`);
      const a = alpha(opacity * num(inherited('stroke-opacity', '1')));
      const w = n(num(inherited('stroke-width', '1')));
      emit(`${a}${color(stroke)} RG ${w} w ${cap} J ${join} j ${path} S`);
    }
    emit('Q');
  }
  draw(root);
  return art;
}
