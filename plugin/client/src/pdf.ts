// PDF 1.4 page sizes are limited to 200 inches per side. Shrink the physical
// page when necessary, retaining every pixel of the source image.
const MAX_POINTS = 200 * 72;
const STRIP_PIXELS = 256 * 1024;

function rgbStream(context: CanvasRenderingContext2D, width: number, height: number) {
  const rows = Math.max(1, Math.floor(STRIP_PIXELS / width));
  let y = 0;
  return new ReadableStream<BufferSource>({
    pull(controller) {
      const count = Math.min(rows, height - y);
      const { data } = context.getImageData(0, y, width, count);
      // The caller has already composited the background. Pack RGB in place
      // in the strip's private ImageData, never allocating a full RGB canvas.
      let out = 0;
      for (let i = 0; i < data.length; i += 4) {
        data[out++] = data[i];
        data[out++] = data[i + 1];
        data[out++] = data[i + 2];
      }
      controller.enqueue(new Uint8Array(data.buffer, data.byteOffset, out));
      y += count;
      if (y === height) controller.close();
    },
  });
}

/** Encode a single opaque canvas as a lossless, single-page PDF. */
export async function canvasToPdf(canvas: HTMLCanvasElement, scale: number): Promise<Blob> {
  const { width, height } = canvas;
  if (!width || !height || !Number.isFinite(scale) || scale <= 0) {
    throw new RangeError('Invalid PDF dimensions or scale');
  }
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D context unavailable');
  const pt = Math.min(72 / 96 / scale, MAX_POINTS / Math.max(width, height));
  const w = (width * pt).toFixed(4);
  const h = (height * pt).toFixed(4);
  if (!Number(w) || !Number(h)) throw new RangeError('PDF page too small');

  const rgb = rgbStream(context, width, height);
  const compress = typeof CompressionStream !== 'undefined';
  const image = await new Response(compress ? rgb.pipeThrough(new CompressionStream('deflate')) : rgb).blob();
  const filter = compress ? '/Filter /FlateDecode ' : '';
  const paint = new Blob([`q\n${w} 0 0 ${h} 0 0 cm\n/Map Do\nQ`]);

  // Blob sizes are byte counts, even for the binary comment and image.
  const parts = [new Blob(['%PDF-1.4\n%', new Uint8Array([226, 227, 207, 211]), '\n'])];
  const entries = ['0000000000 65535 f\r\n'];
  let offset = parts[0].size;
  function object(dictionary: string, stream?: Blob) {
    const body: BlobPart[] = [`${entries.length} 0 obj\n<< ${dictionary}`];
    if (stream) body.push(` /Length ${stream.size} >>\nstream\n`, stream, '\nendstream');
    else body.push(' >>');
    const part = new Blob([...body, '\nendobj\n']);
    parts.push(part);
    entries.push(`${String(offset).padStart(10, '0')} 00000 n\r\n`);
    offset += part.size;
  }
  object('/Type /Catalog /Pages 2 0 R');
  object('/Type /Pages /Kids [3 0 R] /Count 1');
  object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
    '/Resources << /XObject << /Map 5 0 R >> >> /Contents 4 0 R');
  object('', paint);
  object(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
    `${filter}/ColorSpace /DeviceRGB /BitsPerComponent 8`, image);
  const trailer = `xref\n0 ${entries.length}\n${entries.join('')}` +
    `trailer\n<< /Size ${entries.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`;
  return new Blob([...parts, trailer], { type: 'application/pdf' });
}
