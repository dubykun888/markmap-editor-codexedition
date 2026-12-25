import assert from 'node:assert/strict';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { buildSync } from 'esbuild';

const source = buildSync({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['../src/pdf.ts'],
  bundle: true, write: false, format: 'cjs',
}).outputFiles[0].text;

function encoder(compressor) {
  const module = {};
  new Function('module', 'CompressionStream', source)(module, compressor);
  return module.exports.canvasToPdf;
}

const encode = encoder(CompressionStream);

function canvas(width, height) {
  const reads = [];
  return {
    width, height, reads,
    getContext(type) {
      assert.equal(type, '2d');
      return {
        getImageData(x, y, w, h) {
          assert.equal(x, 0);
          assert.equal(w, width);
          reads.push([y, h]);
          const data = new Uint8ClampedArray(w * h * 4);
          for (let i = 0; i < w * h; i++) {
            data.set([i % 256, y + Math.floor(i / w), 233, 255], i * 4);
          }
          return { data };
        },
      };
    },
  };
}

async function inspect(pdf) {
  assert.equal(pdf.type, 'application/pdf');
  const bytes = Buffer.from(await pdf.arrayBuffer());
  const text = bytes.toString('latin1');
  assert.match(text, /^%PDF-1.4/);
  const offset = Number(text.match(/startxref\n(\d+)\n%%EOF\n$/)[1]);
  const table = text.slice(offset).split(/\r?\n/);
  assert.deepEqual(table.slice(0, 3), ['xref', '0 6', '0000000000 65535 f']);
  const objects = [];
  for (let id = 1; id <= 5; id++) {
    const entry = table[id + 2];
    assert.match(entry, /^\d{10} 00000 n$/);
    const start = Number(entry.slice(0, 10));
    assert.ok(text.startsWith(`${id} 0 obj\n`, start));
    objects[id] = start;
  }
  assert.match(text.slice(offset), /trailer\n<< \/Size 6 \/Root 1 0 R >>/);
  assert.match(text, /\/Kids \[3 0 R\] \/Count 1/);
  assert.match(text, /\/Map 5 0 R >> >> \/Contents 4 0 R/);
  function stream(id) {
    const start = text.indexOf('stream\n', objects[id]) + 7;
    const length = Number(text.slice(objects[id], start).match(/\/Length (\d+)/)[1]);
    assert.ok(text.startsWith('\nendstream\nendobj', start + length));
    return bytes.subarray(start, start + length);
  }
  const [, w, h] = text.match(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/);
  assert.equal(stream(4).toString(), `q\n${w} 0 0 ${h} 0 0 cm\n/Map Do\nQ`);
  return { dimensions: [Number(w), Number(h)], image: stream(5), text };
}

test('PDF preserves pixel order and physical size at high DPI in both encoding paths', async () => {
  for (const compress of [true, false]) {
    const toPdf = compress ? encode : encoder(undefined);
    const { text, image, dimensions } = await inspect(await toPdf(canvas(2, 2), 2));
    assert.deepEqual(dimensions, [0.75, 0.75]);
    assert.equal(text.includes('/Filter /FlateDecode'), compress);
    assert.deepEqual([...(compress ? inflateSync(image) : image)], [
      0, 0, 233, 1, 0, 233, 2, 1, 233, 3, 1, 233,
    ]);
  }
});

test('an oversized map reads consecutive strips and scales the page without downsampling', async () => {
  const input = canvas(20_000, 15);
  const { dimensions, text, image } = await inspect(await encode(input, 1));
  assert.deepEqual(dimensions, [14_400, 10.8]);
  assert.match(text, /\/Width 20000 \/Height 15/);
  assert.ok(input.reads.length > 1);
  const pixels = inflateSync(image);
  assert.equal(pixels.length, input.width * input.height * 3);
  for (let y = 0; y < input.height; y++) assert.equal(pixels[y * input.width * 3 + 1], y);
});

test('invalid dimensions and missing 2D context fail before encoding', async () => {
  for (const scale of [0, -1, NaN, Infinity]) await assert.rejects(encode(canvas(4, 8), scale), RangeError);
  await assert.rejects(encode(canvas(0, 1), 1), RangeError);
  await assert.rejects(encode({ width: 1, height: 1, getContext: () => null }, 1), /2D context/);
});
