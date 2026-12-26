// All public coordinates are CSS pixels from the top left of the full map.
// Apply one page transform so even very large canvases stay vector at any zoom.
export interface PdfFont {
  glyphs: [number, number][];
  length: number;
  data: string;
}

export interface Box { x: number; y: number; width: number; height: number }
export interface TextRun extends Box {
  text: string;
  size: number;
  color: string;
  bold?: boolean;
  italic?: boolean;
}

export interface Bookmark {
  title: string;
  x: number;
  y: number;
  children: Bookmark[];
}

export interface Artwork {
  width: number;
  height: number;
  commands: (string | TextRun)[];
  opacity: number[];
  gradients: { coords: number[]; from: string; to: string }[];
}

export interface PdfImage extends Box {
  data: ImageData | Artwork;
}

export interface VectorMap {
  width: number;
  height: number;
  paths: string[];
  labels: TextRun[];
  images: PdfImage[];
  bookmarks: Bookmark[];
}

// PDF numbers have no exponential notation. Never interpolate document text
// into PDF syntax. Text operands use 16-bit CIDs or UTF-16BE hex strings.
export function number(n: number): string {
  if (!Number.isFinite(n) || Math.abs(n) >= 1e21) throw new RangeError('Invalid map coordinate');
  return n.toFixed(6).replace(/\.?0+$/, '') || '0';
}

function hex(value: number) {
  return value.toString(16).padStart(4, '0');
}

function unicode(text: string) {
  let result = '';
  for (let i = 0; i < text.length; i++) result += hex(text.charCodeAt(i));
  return result;
}

function decode(data: string): Uint8Array<ArrayBuffer> {
  const binary = atob(data);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

class Pdf {
  private objects: (Blob | undefined)[] = [];

  reserve(): number {
    return this.objects.push(undefined);
  }

  add(dictionary: string, stream?: Blob, id = this.reserve()) {
    const parts: BlobPart[] = [`${id} 0 obj\n<< ${dictionary}`];
    if (stream) parts.push(` /Length ${stream.size} >>\nstream\n`, stream, '\nendstream');
    else parts.push(' >>');
    parts.push('\nendobj\n');
    this.objects[id - 1] = new Blob(parts);
    return id;
  }

  async stream(dictionary: string, bytes: BlobPart) {
    const source = new Blob([bytes]);
    if (typeof CompressionStream === 'undefined') return this.add(dictionary, source);
    const compressed = source.stream().pipeThrough(new CompressionStream('deflate'));
    return this.add(dictionary + ' /Filter /FlateDecode', await new Response(compressed).blob());
  }

  finish(root: number) {
    const parts: BlobPart[] = [];
    const header = new Blob(['%PDF-1.4\n%', new Uint8Array([226, 227, 207, 211]), '\n']);
    parts.push(header);
    let offset = header.size;
    const entries = ['0000000000 65535 f\r\n'];
    for (const obj of this.objects) {
      if (!obj) throw new Error('Incomplete PDF object');
      entries.push(`${String(offset).padStart(10, '0')} 00000 n\r\n`);
      parts.push(obj);
      offset += obj.size;
    }
    parts.push(`xref\n0 ${entries.length}\n${entries.join('')}` +
      `trailer\n<< /Size ${entries.length} /Root ${root} 0 R >>\nstartxref\n${offset}\n%%EOF\n`);
    return new Blob(parts, { type: 'application/pdf' });
  }
}

// A CID belongs to a Unicode character, even where two characters share a
// glyph. The subset GID and the original Unicode value are separate mappings.
function embedFont(pdf: Pdf, chars: string[], font: PdfFont) {
  if (chars.length !== font.glyphs.length || chars.length > 65535) throw new RangeError('Invalid subset');
  const program = pdf.add(`/Filter /FlateDecode /Length1 ${font.length}`, new Blob([decode(font.data)]));
  const name = '/MMAPSC+MapSans-Regular';
  const descriptor = pdf.add(`/Type /FontDescriptor /FontName ${name} /Flags 4 ` +
    '/FontBBox [-1002 -549 2413 1323] /Ascent 1160 /Descent -288 /CapHeight 733 ' +
    `/ItalicAngle 0 /StemV 80 /FontFile2 ${program} 0 R`);
  const gids = new DataView(new ArrayBuffer((chars.length + 1) * 2));
  const map = [
    '/CIDInit /ProcSet findresource begin', '12 dict begin', 'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /MapSans-UTF16 def', '/CMapType 2 def',
    '1 begincodespacerange', '<0000> <FFFF>', 'endcodespacerange',
  ];
  const codes = new Map<string, { cid: string; width: number }>();
  for (let i = 0; i < chars.length; i++) {
    const [gid, width] = font.glyphs[i];
    const cid = hex(i + 1);
    gids.setUint16((i + 1) * 2, gid);
    codes.set(chars[i], { cid, width });
    if (i % 100 === 0) map.push(`${Math.min(100, chars.length - i)} beginbfchar`);
    map.push(`<${cid}> <${unicode(chars[i])}>`);
    if (i % 100 === 99 || i + 1 === chars.length) map.push('endbfchar');
  }
  map.push('endcmap', 'CMapName currentdict /CMap defineresource pop', 'end', 'end');
  const gidStream = pdf.add('', new Blob([gids.buffer]));
  const cmap = pdf.add('', new Blob([map.join('\n') + '\n']));
  const widths = font.glyphs.map(pair => pair[1]).join(' ');
  const cidFont = pdf.add(`/Type /Font /Subtype /CIDFontType2 /BaseFont ${name} ` +
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ' +
    `/FontDescriptor ${descriptor} 0 R /CIDToGIDMap ${gidStream} 0 R /W [1 [${widths}]]`);
  const ref = pdf.add(`/Type /Font /Subtype /Type0 /BaseFont ${name} /Encoding /Identity-H ` +
    `/DescendantFonts [${cidFont} 0 R] /ToUnicode ${cmap} 0 R`);

  function show(run: TextRun) {
    let encoded = '';
    let units = 0;
    for (const ch of run.text) {
      const char = codes.get(ch)!;
      encoded += char.cid;
      units += char.width;
    }
    // Fit each *rendered line* to its measured width. No full-page screenshot
    // or invisible text layer. The same visible glyphs are used for copying.
    const stretch = units ? run.width * 1000 / (units * run.size) : 1;
    const baseline = run.y + run.height / 2 + run.size * 0.38;
    const stroke = run.bold ? `${run.color} RG ${number(run.size * 0.031)} w 1 j` : '';
    return `q ${run.color} rg ${stroke} BT /F0 ${number(run.size)} Tf ${run.bold ? 2 : 0} Tr ` +
      `${number(stretch)} 0 ${run.italic ? '0.18' : '0'} -1 ${number(run.x)} ${number(baseline)} Tm <${encoded}> Tj ET Q`;
  }
  return { ref, show };
}

// Raster pixels are embedded only for individual image attachments. A soft
// mask preserves transparent PNGs in either theme.
async function embedImage(pdf: Pdf, { data, width, height }: ImageData) {
  const rgb = new Uint8Array(width * height * 3);
  let alpha: Uint8Array<ArrayBuffer> | undefined;
  for (let pixel = 0, i = 0; i < data.length; pixel++, i += 4) {
    rgb[pixel * 3] = data[i];
    rgb[pixel * 3 + 1] = data[i + 1];
    rgb[pixel * 3 + 2] = data[i + 2];
    if (data[i + 3] !== 255) {
      alpha ??= new Uint8Array(width * height).fill(255);
      alpha[pixel] = data[i + 3];
    }
  }
  const image = `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /BitsPerComponent 8`;
  const mask = alpha ? ` /SMask ${await pdf.stream(image + ' /ColorSpace /DeviceGray', alpha)} 0 R` : '';
  return pdf.stream(image + ' /ColorSpace /DeviceRGB' + mask, rgb);
}

// Keep repeated local illustrations as a single PDF form. Text in the form
// shares the page's subset and ToUnicode mapping, and stays selectable.
async function embedArtwork(pdf: Pdf, art: Artwork, font?: ReturnType<typeof embedFont>) {
  const fonts = font ? ` /Font << /F0 ${font.ref} 0 R >>` : '';
  const opacity = art.opacity.map((alpha, i) =>
    `/A${i} << /CA ${number(alpha)} /ca ${number(alpha)} >>`);
  const gradients = art.gradients.map(({ coords, from, to }, i) =>
    `/G${i} << /ShadingType 2 /ColorSpace /DeviceRGB /Coords [${coords.map(number).join(' ')}] ` +
    `/Function << /FunctionType 2 /Domain [0 1] /C0 [${from}] /C1 [${to}] /N 1 >> /Extend [true true] >>`);
  const resources = fonts + (opacity.length ? ` /ExtGState << ${opacity.join(' ')} >>` : '') +
    (gradients.length ? ` /Shading << ${gradients.join(' ')} >>` : '');
  const body = art.commands.map(cmd => typeof cmd === 'string' ? cmd : font!.show(cmd)).join('\n');
  return pdf.stream(`/Type /XObject /Subtype /Form /BBox [0 0 ${number(art.width)} ${number(art.height)}] ` +
    `/Resources <<${resources} >>`, body);
}

function outline(pdf: Pdf, roots: Bookmark[], page: number, scale: number, height: number) {
  if (!roots.length) return '';
  const root = pdf.reserve();
  function children(nodes: Bookmark[], parent: number): string {
    if (!nodes.length) return '';
    const ids = nodes.map(() => pdf.reserve());
    nodes.forEach((node, i) => {
      const prev = i > 0 ? ` /Prev ${ids[i - 1]} 0 R` : '';
      const next = i + 1 < ids.length ? ` /Next ${ids[i + 1]} 0 R` : '';
      const x = number(Math.max(0, node.x - 24) * scale);
      const y = number((height - Math.max(0, node.y - 24)) * scale);
      pdf.add(`/Title <feff${unicode(node.title)}> /Parent ${parent} 0 R${prev}${next} ` +
        `/Dest [${page} 0 R /XYZ ${x} ${y} null]` + children(node.children, ids[i]), undefined, ids[i]);
    });
    const count = parent === root ? ids.length : -ids.length;
    return ` /First ${ids[0]} 0 R /Last ${ids.at(-1)} 0 R /Count ${count}`;
  }
  pdf.add('/Type /Outlines' + children(roots, root), undefined, root);
  return ` /Outlines ${root} 0 R`;
}

export async function vectorPdf(map: VectorMap, loadFont: (characters: string) => Promise<PdfFont>) {
  if (![map.width, map.height].every(n => Number.isFinite(n) && n > 0)) throw new RangeError('Invalid size');
  const pdf = new Pdf();
  const catalog = pdf.reserve();
  const pages = pdf.reserve();
  const page = pdf.reserve();
  const scale = Math.min(72 / 96, 14400 / Math.max(map.width, map.height));
  const width = number(map.width * scale);
  const height = number(map.height * scale);
  const content = [`q ${number(scale)} 0 0 -${number(scale)} 0 ${height} cm`, ...map.paths];
  const resources: string[] = [];
  const unique = new Set(map.labels.map(run => run.text).join(''));
  const imageRefs = new Map<PdfImage['data'], string>();
  for (const data of new Set(map.images.map(image => image.data))) {
    if ('commands' in data) {
      for (const cmd of data.commands) {
        if (typeof cmd !== 'string') for (const ch of cmd.text) unique.add(ch);
      }
    }
  }
  let missing = 0;
  let font: ReturnType<typeof embedFont> | undefined;
  if (unique.size) {
    const characters = [...unique];
    const subset = await loadFont(characters.join(''));
    missing = subset.glyphs.filter(([id]) => !id).length;
    font = embedFont(pdf, characters, subset);
  }
  const fonts = font ? ` /Font << /F0 ${font.ref} 0 R >>` : '';
  for (const { x, y, width: w, height: h, data } of map.images) {
    let key = imageRefs.get(data);
    if (!key) {
      key = '/Im' + imageRefs.size;
      imageRefs.set(data, key);
      const ref = 'commands' in data ? await embedArtwork(pdf, data, font) : await embedImage(pdf, data);
      resources.push(`${key} ${ref} 0 R`);
    }
    const placement = 'commands' in data ? [w / data.width, 0, 0, h / data.height, x, y] : [w, 0, 0, -h, x, y + h];
    content.push(`q ${placement.map(number).join(' ')} cm ${key} Do Q`);
  }
  for (const label of map.labels) content.push(font!.show(label));
  content.push('Q');
  const pageContent = await pdf.stream('', content.join('\n'));
  const images = resources.length ? ` /XObject << ${resources.join(' ')} >>` : '';
  pdf.add(`/Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${width} ${height}] ` +
    `/Resources <<${fonts}${images} >> /Contents ${pageContent} 0 R`, undefined, page);
  pdf.add(`/Type /Pages /Kids [${page} 0 R] /Count 1`, undefined, pages);
  pdf.add(`/Type /Catalog /Pages ${pages} 0 R` + outline(pdf, map.bookmarks, page, scale, map.height), undefined, catalog);
  return { file: pdf.finish(catalog), missing };
}
