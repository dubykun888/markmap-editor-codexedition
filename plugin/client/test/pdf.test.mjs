import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSync } from 'esbuild';
import { pdfFont } from '../../host/pdf-font.js';
import { readPdf } from '../../../tests/read-pdf.mjs';

const source = buildSync({
  absWorkingDir: import.meta.dirname,
  entryPoints: ['../src/pdf.ts'],
  bundle: true, write: false, format: 'cjs',
}).outputFiles[0].text;

function encoder(compressor) {
  const module = {};
  new Function('module', 'CompressionStream', source)(module, compressor);
  return module.exports.vectorPdf;
}

const encode = encoder(CompressionStream);
const empty = { width: 384, height: 128, paths: [], labels: [], images: [], bookmarks: [] };
const run = text => ({ text, x: 30, y: 24, width: 240, height: 20, size: 14, color: '0.1 0.2 0.3' });
const bookmark = (title, children = []) => ({ title, x: 32, y: 30, children });
async function inspect({ file }) {
  assert.equal(file.type, 'application/pdf');
  return readPdf(Buffer.from(await file.arrayBuffer()));
}

test('visible PDF text round-trips Chinese, symbols, astral characters and PDF syntax', async () => {
  const text = '计划 🚀 ✅ ** (v2.7) <ABC> \\ /Title 7 0 R # 50% 目标';
  const chars = Array.from({ length: 212 }, (_, i) => String.fromCharCode(0x4e00 + i)).join('');
  const map = {
    ...empty, paths: ['10 12 m 22 12 30 20 50 20 c S'],
    labels: [{ ...run(text), bold: true, italic: true }, run(chars)],
    bookmarks: [bookmark('大纲', [bookmark('A 🚀'), bookmark('B')])],
  };
  for (const compressor of [CompressionStream, undefined]) {
    const result = await encoder(compressor)(map, pdfFont);
    const pdf = await inspect(result);
    assert.deepEqual(pdf.dimensions, [288, 96]);
    assert.deepEqual(pdf.lines, [text, chars]);
    assert.deepEqual(pdf.titles, ['大纲', 'A 🚀', 'B']);
    assert.match(pdf.dicts, /\/Type \/Outlines/);
    assert.match(pdf.dicts, /\/Dest \[3 0 R \/XYZ 6 91\.5 null\]/);
    assert.match(pdf.dicts, /\/Subtype \/CIDFontType2/);
    assert.match(pdf.content, / c S\b/);
    assert.match(pdf.content, /2 Tr/);
    assert.doesNotMatch(pdf.content, /3 Tr|\/Title/);
    assert.equal(pdf.images.length, 0);
    assert.deepEqual(pdf.missing, []);
    assert.equal(result.missing, 0);
    assert.ok(result.file.size < 150_000, 'ships a subset, not the whole font');
  }
});

test('long maps stay vector at the PDF page size limit without a bitmap allocation', async () => {
  const map = { ...empty, width: 200_000, height: 1200, labels: [run('最右侧主题')] };
  const pdf = await inspect(await encode(map, pdfFont));
  assert.deepEqual(pdf.dimensions, [14400, 86.4]);
  assert.match(pdf.content, /^q 0\.072 0 0 -0\.072 0 86\.4 cm/);
  assert.deepEqual(pdf.lines, ['最右侧主题']);
  assert.equal(pdf.images.length, 0);
});

test('repeated pictures share one image and transparency mask, independent of page size', async () => {
  const img = { x: 25, y: 24, width: 40, height: 20,
    data: { width: 2, height: 1, data: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 40]) } };
  const pdf = await inspect(await encode({ ...empty, images: [img, { ...img, x: 114 }] }, assert.fail));
  assert.equal(pdf.images.length, 2);
  assert.deepEqual([...pdf.images[0].stream], [255, 40]);
  assert.deepEqual([...pdf.images[1].stream], [1, 2, 3, 4, 5, 6]);
  assert.match(pdf.images[1].dict, /\/SMask/);
  assert.equal(pdf.content.match(/\/Im0 Do/g).length, 2);
});

test('missing glyphs are reported once while preserving the original Unicode value', async () => {
  const text = '未收录 \u{10ffff}\u{10ffff}';
  const result = await encode({ ...empty, labels: [run(text)] }, pdfFont);
  assert.equal(result.missing, 1);
  const pdf = await inspect(result);
  assert.deepEqual(pdf.missing, ['\u{10ffff}']);
  assert.deepEqual(pdf.lines, [text]);
});

test('invalid dimensions, invalid subset and untrusted font arguments fail early', async () => {
  for (const width of [0, -1, NaN, Infinity]) {
    await assert.rejects(encode({ ...empty, width }, pdfFont), RangeError);
  }
  await assert.rejects(encode({ ...empty, labels: [run('abc')] }, async () => ({ glyphs: [] })), RangeError);
  for (const bad of [null, {}, '', '\ud83d', 'abcaa']) {
    await assert.rejects(pdfFont(bad), { code: 'INVALID_REQUEST' });
  }
  await assert.rejects(pdfFont('A'.repeat(65536)), { code: 'TOO_LARGE' });
});
